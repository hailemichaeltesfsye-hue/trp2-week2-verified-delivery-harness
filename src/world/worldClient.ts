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
      await client.connect(transport);
      this.client = client;
      return client;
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
    const client = await this.connect();
    const res = await client.listTools();
    this.cachedTools = res.tools;
    return res.tools;
  }

  async hasTool(name: string): Promise<boolean> {
    const tools = await this.listTools();
    return tools.some((t) => t.name === name);
  }

  async callTool<T = unknown>(name: string, args: Record<string, unknown> = {}, maxAttempts = 4): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const client = await this.connect();
        const res = await client.callTool({ name, arguments: args });
        if (res.isError) {
          const errText = JSON.stringify(res.content ?? res);
          if ((errText.includes('503') || errText.includes('502') || errText.includes('504') || errText.includes('unavailable')) && attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 400 * attempt));
            continue;
          }
          throw new Error(`World tool ${name} returned error: ${errText}`);
        }
        if (res.structuredContent !== undefined && res.structuredContent !== null && (typeof res.structuredContent !== 'object' || Array.isArray(res.structuredContent) || Object.keys(res.structuredContent as Record<string, unknown>).length > 0)) {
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
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        const transient =
          msg.includes('503') ||
          msg.includes('502') ||
          msg.includes('504') ||
          msg.includes('unavailable') ||
          msg.includes('ECONNRESET') ||
          msg.includes('fetch') ||
          msg.includes('closed') ||
          msg.includes('session');
        if (transient && attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
          this.client = null;
          continue;
        }
        throw err;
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
