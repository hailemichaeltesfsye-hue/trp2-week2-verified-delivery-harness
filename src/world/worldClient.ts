import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export interface WorldReleaseInput {
  product_id: string;
  version: string;
  repo_url: string;
  commit_sha: string;
  image_digest?: string;
  notes?: string;
}

export class WorldMcpClient {
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;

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
      const client = new Client({ name: this.clientName, version: '0.1.0' });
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
    const client = await this.connect();
    const res = await client.listTools();
    return res.tools;
  }

  async callTool<T = unknown>(name: string, args: Record<string, unknown> = {}, maxAttempts = 4): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const client = await this.connect();
        const res = await client.callTool({ name, arguments: args });
        if (res.isError) {
          const errText = JSON.stringify(res.content ?? res);
          if (errText.includes('503') && attempt < maxAttempts) {
            await new Promise((r) => setTimeout(r, 400 * attempt));
            continue;
          }
          throw new Error(`World tool ${name} returned error: ${errText}`);
        }
        if (res.structuredContent !== undefined) {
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

  worldBrief() {
    return this.callTool<Record<string, unknown>>('world_brief', {});
  }

  worldAsk(person_id: string, question: string) {
    return this.callTool<Record<string, unknown>>('world_ask', { person_id, question });
  }

  worldClock() {
    return this.callTool<Record<string, unknown>>('world_clock', {});
  }

  markBuildComplete(order_id: string, release: WorldReleaseInput) {
    return this.callTool<Record<string, unknown>>('mark_build_complete', { order_id, release });
  }

  reportChangeLive(order_id: string, version: string, commit_sha: string) {
    return this.callTool<Record<string, unknown>>('report_change_live', {
      order_id,
      version,
      commit_sha,
    });
  }
}
