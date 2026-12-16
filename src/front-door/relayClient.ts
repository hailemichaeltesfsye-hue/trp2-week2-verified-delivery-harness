import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { HarnessRuntime } from './mcpServer.js';

export interface RelayWebhookEvent {
  run_id?: string;
  product_id?: string;
  webhook_id?: string;
  type?: string;
  timestamp?: string;
  data?: unknown;
}

export function startRelayLoop(params: {
  relayUrl: string;
  relayKey: string;
  runtime: HarnessRuntime;
  onWebhook: (evt: RelayWebhookEvent) => Promise<Record<string, unknown>>;
}): () => void {
  let stopped = false;
  const replyCache = new Map<string, Record<string, unknown>>();
  let pollClient: Client | null = null;
  let replyClient: Client | null = null;
  let replyConnecting: Promise<Client> | null = null;

  async function createConnectedClient(suffix: string): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL(params.relayUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${params.relayKey}`,
        },
      },
    });
    const next = new Client({ name: `copperline-relay-${suffix}`, version: '0.2.0' });
    await next.connect(transport);
    return next;
  }

  async function ensurePollClient(): Promise<Client> {
    if (pollClient) return pollClient;
    pollClient = await createConnectedClient('poll');
    return pollClient;
  }

  async function ensureReplyClient(): Promise<Client> {
    if (replyClient) return replyClient;
    if (replyConnecting) return replyConnecting;
    replyConnecting = createConnectedClient('reply').then((c) => {
      replyClient = c;
      return c;
    }).finally(() => {
      replyConnecting = null;
    });
    return replyConnecting;
  }

  function parseMcpResult<T>(res: Awaited<ReturnType<Client['callTool']>>): T {
    if (res.structuredContent !== undefined) return res.structuredContent as T;
    const txt = Array.isArray(res.content)
      ? res.content.find((x): x is { type: 'text'; text: string } => x.type === 'text')?.text
      : undefined;
    if (txt) {
      try {
        return JSON.parse(txt) as T;
      } catch {
        return { text: txt } as T;
      }
    }
    return (res as unknown) as T;
  }

  async function callPollTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown>
  ): Promise<T> {
    const c = await ensurePollClient();
    const res = await c.callTool({ name, arguments: args });
    return parseMcpResult<T>(res);
  }

  async function callReplyTool<T = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown>
  ): Promise<T> {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const c = await ensureReplyClient();
        const res = await c.callTool({ name, arguments: args });
        return parseMcpResult<T>(res);
      } catch (err) {
        if (replyClient) {
          await replyClient.close().catch(() => {});
          replyClient = null;
        }
        if (attempt === 2) throw err;
      }
    }
    throw new Error('Unreachable');
  }

  async function handleItem(item: Record<string, unknown>): Promise<Record<string, unknown>> {
    const msgId = String(item.message_id || '');
    const webhookId = item.webhook_id ? String(item.webhook_id) : '';
    const cacheKey = webhookId ? `wh:${webhookId}` : msgId ? `msg:${msgId}` : '';

    if (cacheKey && replyCache.has(cacheKey)) {
      return replyCache.get(cacheKey)!;
    }

    const kind = String(item.kind || 'call');
    let output: Record<string, unknown>;

    console.log('[relay] <- inbox kind=' + kind + ' msg=' + msgId);
    if (kind === 'health' || kind === 'probe') {
      output = { ok: true, ...params.runtime.describe() };
    } else if (kind === 'webhook') {
      const body = (item.payload ?? item.body ?? item.data ?? item) as Record<string, unknown>;
      output = await params.onWebhook({
        run_id: item.run_id ? String(item.run_id) : body.run_id ? String(body.run_id) : undefined,
        product_id: item.product_id ? String(item.product_id) : body.product_id ? String(body.product_id) : undefined,
        webhook_id: webhookId || msgId,
        type: String(body.type || item.event_type || item.type || 'webhook'),
        timestamp: String(body.timestamp || item.timestamp || new Date().toISOString()),
        data: body.data !== undefined ? body.data : body,
      });
    } else {
      const toolName = String(item.tool || item.tool_name || item.name || item.method || '');
      console.log('[relay] <- call ' + toolName + ' msg=' + msgId);
      const args = (item.arguments ?? item.args ?? item.input ?? item.params ?? {}) as Record<string, unknown>;

      if (toolName === 'describe') {
        output = params.runtime.describe();
      } else if (toolName === 'submit_order') {
        output = (await params.runtime.submitOrder(args as Parameters<HarnessRuntime['submitOrder']>[0])) as Record<
          string,
          unknown
        >;
      } else if (toolName === 'order_status') {
        output = params.runtime.getOrderStatus(String(args.order_id || '')) as Record<string, unknown>;
      } else if (toolName === 'deliver') {
        output = (await params.runtime.deliver(args as Parameters<HarnessRuntime['deliver']>[0])) as unknown as Record<
          string,
          unknown
        >;
      } else {
        throw new Error(`Unsupported relay tool call: ${toolName}`);
      }
    }

    if (cacheKey) {
      replyCache.set(cacheKey, output);
    }
    return output;
  }

  void (async () => {
    console.log(`[relay] Connecting to ${params.relayUrl}`);
    void ensureReplyClient().catch(() => {});
    while (!stopped) {
      try {
        const poll = await callPollTool<{ item?: Record<string, unknown> | null }>('endpoint_inbox_next', {
          wait_s: 20,
        });
        const item = poll?.item;
        if (!item) continue;

        const messageId = String(item.message_id || '');
        const ackPromise = messageId
          ? callReplyTool('endpoint_inbox_ack', { message_id: messageId }).catch(() => {})
          : Promise.resolve();

        void (async () => {
          try {
            const output = await handleItem(item);
            if (messageId) {
              await callReplyTool('endpoint_reply', { message_id: messageId, output });
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error('[relay] Item handling failed:', msg);
            if (messageId) {
              await callReplyTool('endpoint_reply', {
                message_id: messageId,
                error: { code: 'internal_error', message: msg.slice(0, 400) },
              }).catch(() => {});
            }
          }
        })();

        await ackPromise;
      } catch (err) {
        console.warn('[relay] Poll error, reconnecting:', err instanceof Error ? err.message : String(err));
        const active = pollClient as Client | null;
        if (active) {
          await active.close().catch(() => {});
          pollClient = null;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  })();

  return () => {
    stopped = true;
    if (pollClient) void pollClient.close().catch(() => {});
    if (replyClient) void replyClient.close().catch(() => {});
  };
}
