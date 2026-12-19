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
  let consecutivePollFailures = 0;

  function extractErrorDetails(err: unknown): { status: number | null; message: string; retryAfter: number | null } {
    const seen = new Set<unknown>();
    let current: unknown = err;
    let status: number | null = null;
    let retryAfter: number | null = null;
    let message = err instanceof Error ? err.message : String(err);

    for (let depth = 0; current && depth < 5; depth++) {
      if (seen.has(current)) break;
      seen.add(current);
      if (typeof current === 'object') {
        const record = current as Record<string, unknown>;
        const candidates = [
          record.status,
          record.statusCode,
          record.code,
          (record.response as Record<string, unknown> | undefined)?.status,
        ];
        for (const candidate of candidates) {
          const parsed = Number(candidate);
          if (Number.isInteger(parsed) && parsed >= 100 && parsed <= 599) {
            status = parsed;
            break;
          }
        }
        const headers =
          (record.headers as Record<string, unknown> | undefined) ??
          ((record.response as Record<string, unknown> | undefined)?.headers as Record<string, unknown> | undefined);
        if (headers) {
          const headerGet =
            typeof (headers as { get?: unknown }).get === 'function'
              ? (headers as { get: (name: string) => unknown }).get.bind(headers)
              : null;
          const rawRetry =
            headers['retry-after'] ??
            headers['Retry-After'] ??
            (headerGet ? headerGet('retry-after') : undefined);
          if (typeof rawRetry === 'string' || typeof rawRetry === 'number') {
            const raw = String(rawRetry).trim();
            const seconds = Number(raw);
            if (Number.isFinite(seconds) && seconds >= 0) {
              retryAfter = Math.ceil(seconds * 1000);
            } else {
              const dateMs = Date.parse(raw);
              if (Number.isFinite(dateMs)) retryAfter = Math.max(0, dateMs - Date.now());
            }
          }
        }
      }
      const match = String(
        typeof current === 'object'
          ? ((current as Record<string, unknown>).message ?? (current as Record<string, unknown>).body ?? message)
          : current
      ).match(/\b([45]\d{2})\b/);
      if (!status && match) status = Number(match[1]);
      message =
        typeof current === 'object'
          ? String((current as Record<string, unknown>).message ?? message)
          : String(current);
      current = typeof current === 'object' ? (current as Record<string, unknown>).cause : undefined;
    }

    if (!status) {
      const match = message.match(/\b([45]\d{2})\b/);
      if (match) status = Number(match[1]);
    }
    return { status, message: message.replace(/\s+/g, ' ').trim().slice(0, 240), retryAfter };
  }

  function isExplicitExpiredToken(message: string): boolean {
    return /\b(expired|closed|revoked|invalid[_ -]?token|unauthorized)\b/i.test(message);
  }

  function nextPollDelay(retryAfter: number | null): number {
    if (retryAfter !== null) {
      const delay = Math.min(30_000, Math.max(1000, retryAfter));
      const jitter = Math.floor(Math.random() * 250);
      return Math.min(30_000, delay + jitter);
    }
    const exponential = Math.min(30_000, 1000 * Math.pow(2, consecutivePollFailures));
    const jitter = Math.floor(Math.random() * 250);
    return Math.min(30_000, exponential + jitter);
  }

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
    const res = await c.callTool({ name, arguments: args }, undefined, { timeout: 30_000 });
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
        consecutivePollFailures = 0;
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
        const details = extractErrorDetails(err);
        if (
          details.status === 401 ||
          details.status === 403 ||
          isExplicitExpiredToken(details.message)
        ) {
          console.error(
            `[relay] Poll stopped: ${details.status ? 'HTTP ' + details.status : 'expired or closed relay token'} (${details.message.slice(0, 160) || 'authentication rejected'}).`
          );
          stopped = true;
        }
        const active = pollClient as Client | null;
        if (active) {
          await active.close().catch(() => {});
          pollClient = null;
        }
        if (stopped) break;

        const delay = nextPollDelay(details.retryAfter);
        const statusLabel = details.status ? `HTTP ${details.status}` : 'network/error';
        const htmlText = /<(?:!doctype|html|head|body)\b/i.test(details.message);
        const shortMessage = htmlText
          ? 'HTML error response'
          : details.message.replace(/^.*?(?:HTTP\s*\d{3}:?\s*)?/i, '').slice(0, 100);
        console.warn(
          `[relay] Poll ${statusLabel}${shortMessage ? ': ' + shortMessage : ''}; retrying in ${(delay / 1000).toFixed(1)}s`
        );
        consecutivePollFailures = Math.min(
          5,
          consecutivePollFailures + 1
        );
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  })();

  return () => {
    stopped = true;
    if (pollClient) void pollClient.close().catch(() => {});
    if (replyClient) void replyClient.close().catch(() => {});
  };
}
