import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export interface WorldReleaseInput {
  product_id: string;
  version: string;
  repo_url: string;
  commit_sha: string;
  image_digest?: string;
  webhook_url?: string;
  endpoints?: Record<string, string>;
  notes?: string;
}

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 4;

function getErrorDetails(err: unknown): { message: string; status: number | null; retryAfterMs: number | null } {
  const seen = new Set<unknown>();
  let current: unknown = err;
  let message = err instanceof Error ? err.message : String(err);
  let status: number | null = null;
  let retryAfterMs: number | null = null;

  for (let depth = 0; current && depth < 5; depth++) {
    if (seen.has(current)) break;
    seen.add(current);
    if (typeof current === 'object') {
      const record = current as Record<string, unknown>;
      const response = record.response && typeof record.response === 'object'
        ? record.response as Record<string, unknown>
        : undefined;
      for (const candidate of [record.status, record.statusCode, response?.status]) {
        const parsed = Number(candidate);
        if (Number.isInteger(parsed) && parsed >= 100 && parsed <= 599) {
          status = parsed;
          break;
        }
      }
      const headers = (record.headers ?? response?.headers) as
        | (Record<string, unknown> & { get?: (name: string) => unknown })
        | undefined;
      if (headers) {
        const getHeader = typeof headers.get === 'function' ? headers.get.bind(headers) : null;
        const raw =
          headers['retry-after'] ??
          headers['Retry-After'] ??
          (getHeader ? getHeader('retry-after') : undefined);
        if (typeof raw === 'string' || typeof raw === 'number') {
          const value = String(raw).trim();
          const seconds = Number(value);
          if (Number.isFinite(seconds) && seconds >= 0) retryAfterMs = Math.ceil(seconds * 1000);
          else {
            const date = Date.parse(value);
            if (Number.isFinite(date)) retryAfterMs = Math.max(0, date - Date.now());
          }
        }
      }
      const data = record.data && typeof record.data === 'object'
        ? JSON.stringify(record.data)
        : '';
      const match = `${String(record.message ?? '')} ${data}`.match(/\b([45]\d{2})\b/);
      if (!status && match) status = Number(match[1]);
      message = String(record.message ?? message);
      current = record.cause;
    } else {
      const match = String(current).match(/\b([45]\d{2})\b/);
      if (!status && match) status = Number(match[1]);
      message = String(current);
      break;
    }
  }
  if (!status) {
    const match = message.match(/\b([45]\d{2})\b/);
    if (match) status = Number(match[1]);
  }
  return { message, status, retryAfterMs };
}

function isAuthenticationFailure(err: unknown): boolean {
  const { message, status } = getErrorDetails(err);
  return (
    status === 401 ||
    status === 403 ||
    /\b(?:token|credential|authorization)\b.{0,40}\b(?:expired|closed|revoked|invalid)\b|\b(?:expired|closed|revoked)\b.{0,40}\b(?:token|credential)\b/i.test(
      message
    )
  );
}

function isTransientFailure(err: unknown): boolean {
  const { message, status } = getErrorDetails(err);
  if (status === 401 || status === 403) return false;
  return (
    status === 408 ||
    status === 425 ||
    status === 429 ||
    (status !== null && status >= 500) ||
    /\b(?:timeout|timed out|temporarily unavailable|busy|ECONNRESET|ECONNREFUSED|ETIMEDOUT|network|fetch failed|connection closed|session closed|-32001)\b/i.test(
      message
    )
  );
}

export function isRetryableWorldError(err: unknown): boolean {
  return isTransientFailure(err) && !isAuthenticationFailure(err);
}

export function isWorldAuthenticationError(err: unknown): boolean {
  return isAuthenticationFailure(err);
}

export class WorldMcpClient {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;
  private cachedTools: Array<{ name: string; description?: string; inputSchema?: unknown }> | null = null;

  constructor(
    private readonly mcpUrl: string,
    private readonly token: string,
    private readonly clientName = 'copperline-harness-world-client'
  ) {}

  async connect(): Promise<Client> {
    if (this.client) return this.client;
    if (this.connecting) return this.connecting;

    this.connecting = (async () => {
      const transport = new StreamableHTTPClientTransport(new URL(this.mcpUrl), {
        requestInit: {
          headers: {
            Authorization: `Bearer ${this.token}`,
          },
        },
      });
      const client = new Client({ name: this.clientName, version: '0.2.0' });
      try {
        await client.connect(transport, { timeout: REQUEST_TIMEOUT_MS });
        this.client = client;
        return client;
      } catch (err) {
        await client.close().catch(() => {});
        throw err;
      }
    })();

    try {
      return await this.connecting;
    } finally {
      this.connecting = null;
    }
  }

  async close(): Promise<void> {
    if (this.client) {
      await this.client.close().catch(() => {});
      this.client = null;
    }
  }

  async listTools(): Promise<Array<{ name: string; description?: string; inputSchema?: unknown }>> {
    if (this.cachedTools) return this.cachedTools;
    return this.withRetry('listTools', async () => {
      const client = await this.connect();
      const res = await client.listTools(undefined, { timeout: REQUEST_TIMEOUT_MS });
      this.cachedTools = res.tools;
      return res.tools;
    });
  }

  async hasTool(name: string): Promise<boolean> {
    const tools = await this.listTools();
    return tools.some((t) => t.name === name);
  }

  async callTool<T = unknown>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    return this.withRetry(`tool ${name}`, async () => {
      const client = await this.connect();
      const res = await client.callTool({ name, arguments: args }, undefined, { timeout: REQUEST_TIMEOUT_MS });
      if (res.isError) {
        const errText = JSON.stringify(res.content ?? res);
        throw new Error(`World tool ${name} returned error: ${errText}`);
      }
      if (
        res.structuredContent !== undefined &&
        res.structuredContent !== null &&
        (typeof res.structuredContent !== 'object' ||
          Array.isArray(res.structuredContent) ||
          Object.keys(res.structuredContent as Record<string, unknown>).length > 0)
      ) {
        return res.structuredContent as T;
      }
      const firstText = Array.isArray(res.content)
        ? res.content.find((c): c is { type: 'text'; text: string } => c.type === 'text')?.text
        : undefined;
      if (firstText) {
        try {
          return JSON.parse(firstText) as T;
        } catch {
          return firstText as T;
        }
      }
      return res as T;
    });
  }

  private async withRetry<T>(label: string, operation: () => Promise<T>, maxAttempts = MAX_ATTEMPTS): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        return await operation();
      } catch (err) {
        lastError = err;
        if (isAuthenticationFailure(err) || !isTransientFailure(err) || attempt === maxAttempts) {
          throw err;
        }
        const { message, status, retryAfterMs } = getErrorDetails(err);
        const baseDelay = Math.min(16_000, 1000 * 2 ** (attempt - 1));
        const delay = Math.max(baseDelay + Math.floor(Math.random() * 250), retryAfterMs ?? 0);
        console.warn(
          `[world] ${label} failed${status ? ` (HTTP ${status})` : ''}; retry ${attempt + 1}/${maxAttempts} in ${delay}ms: ${message.slice(0, 180)}`
        );
        const staleClient = this.client;
        this.client = null;
        this.cachedTools = null;
        if (staleClient) await staleClient.close().catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
    throw lastError;
  }

  async worldBrief(): Promise<Record<string, unknown>> {
    if (await this.hasTool('view')) {
      return this.callTool<Record<string, unknown>>('view', {});
    }
    return this.callTool<Record<string, unknown>>('world_brief', {});
  }

  async worldAsk(persona_id: string, question: string): Promise<Record<string, unknown>> {
    const q = question.slice(0, 500);
    if (await this.hasTool('ask_person')) {
      return this.callTool<Record<string, unknown>>('ask_person', { persona_id, question: q });
    }
    return this.callTool<Record<string, unknown>>('world_ask', { person_id: persona_id, question: q });
  }

  async worldClock(): Promise<Record<string, unknown>> {
    if (await this.hasTool('world_clock')) {
      return this.callTool<Record<string, unknown>>('world_clock', {});
    }
    return this.worldBrief();
  }

  markBuildComplete(order_id: string, release: WorldReleaseInput) {
    return this.callTool<Record<string, unknown>>('mark_build_complete', { order_id, release });
  }

  reportChangeLive(order_id: string, version: string, commit_sha: string, endpoints?: Record<string, string>) {
    return this.callTool<Record<string, unknown>>('report_change_live', {
      order_id,
      version,
      commit_sha,
      ...(endpoints ? { endpoints } : {}),
    });
  }
}
