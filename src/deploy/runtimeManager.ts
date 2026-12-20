import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';

export interface DeliveryPayload {
  product_id: string;
  request_id: string;
  kind: string;
  virtual_now: string;
  payload: unknown;
}

export interface WorkerDeliveryResponse {
  request_id: string;
  status: 'handled' | 'deferred' | 'rejected';
  served_by_version: string;
  summary: string;
}

export interface WorkerSlot {
  productId: string;
  version: string;
  port: number;
  proc: ChildProcess;
  inFlight: number;
  draining: boolean;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (addr && typeof addr === 'object') {
        const port = addr.port;
        srv.close(() => resolve(port));
      } else {
        srv.close(() => reject(new Error('Failed to allocate free port')));
      }
    });
  });
}

async function waitForHealth(port: number, timeoutMs = 12000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (res.ok) return;
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Worker on port ${port} failed health check within ${timeoutMs}ms`);
}

export class BlueGreenRuntimeManager {
  private readonly activeSlots = new Map<string, WorkerSlot>();

  constructor(private readonly drainTimeoutMs = 30000) {}

  getActiveVersion(productId: string): string | null {
    return this.activeSlots.get(productId)?.version ?? null;
  }

  async startCandidate(params: {
    productId: string;
    version: string;
    workerEntryPath: string;
    cwd: string;
    env: Record<string, string>;
  }): Promise<WorkerSlot> {
    const port = await getFreePort();
    let mcpSdkClientUrl = '';
    let mcpSdkHttpUrl = '';
    try {
      mcpSdkClientUrl = import.meta.resolve('@modelcontextprotocol/sdk/client/index.js');
      mcpSdkHttpUrl = import.meta.resolve('@modelcontextprotocol/sdk/client/streamableHttp.js');
    } catch {
      // worker falls back to standard module resolution or HTTP fetch
    }
    const proc = spawn(process.execPath, [params.workerEntryPath], {
      cwd: params.cwd,
      env: {
        ...process.env,
        ...params.env,
        ...(mcpSdkClientUrl ? { MCP_SDK_CLIENT_URL: mcpSdkClientUrl } : {}),
        ...(mcpSdkHttpUrl ? { MCP_SDK_HTTP_URL: mcpSdkHttpUrl } : {}),
        WORKER_PORT: String(port),
        PRODUCT_ID: params.productId,
        PRODUCT_VERSION: params.version,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    proc.stdout?.on('data', (d) => process.stdout.write(`[${params.productId}:${params.version}] ${d}`));
    proc.stderr?.on('data', (d) => process.stderr.write(`[${params.productId}:${params.version} ERR] ${d}`));

    try {
      await waitForHealth(port, 12000);
    } catch (err) {
      proc.kill('SIGKILL');
      throw err;
    }

    return {
      productId: params.productId,
      version: params.version,
      port,
      proc,
      inFlight: 0,
      draining: false,
    };
  }

  async deliverToSlot(slot: WorkerSlot, input: DeliveryPayload): Promise<WorkerDeliveryResponse> {
    slot.inFlight += 1;
    try {
      const res = await fetch(`http://127.0.0.1:${slot.port}/deliver`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      if (!res.ok) {
        const errText = await res.text();
        throw new Error(`Worker ${slot.version} returned HTTP ${res.status}: ${errText}`);
      }
      const data = (await res.json()) as Partial<WorkerDeliveryResponse>;
      return {
        request_id: input.request_id,
        status: data.status ?? 'handled',
        served_by_version: slot.version,
        summary: data.summary ?? `Served by ${slot.version}`,
      };
    } finally {
      slot.inFlight -= 1;
    }
  }

  promoteCandidate(candidate: WorkerSlot): void {
    const previousSlot = this.activeSlots.get(candidate.productId);
    this.activeSlots.set(candidate.productId, candidate);
    if (previousSlot && previousSlot !== candidate) {
      previousSlot.draining = true;
      void this.drainAndStop(previousSlot);
    }
  }

  discardCandidate(candidate: WorkerSlot): void {
    candidate.proc.kill('SIGTERM');
    setTimeout(() => {
      if (!candidate.proc.killed) candidate.proc.kill('SIGKILL');
    }, 1500).unref();
  }

  private async drainAndStop(slot: WorkerSlot): Promise<void> {
    const maxWait = Date.now() + this.drainTimeoutMs;
    while (slot.inFlight > 0 && Date.now() < maxWait) {
      await new Promise((r) => setTimeout(r, 50));
    }
    slot.proc.kill('SIGTERM');
    setTimeout(() => {
      if (!slot.proc.killed) slot.proc.kill('SIGKILL');
    }, 2000).unref();
  }

  async deliver(input: DeliveryPayload): Promise<WorkerDeliveryResponse> {
    const slot = this.activeSlots.get(input.product_id);
    if (!slot) {
      throw new Error(`No live deployment found for product ${input.product_id}`);
    }
    return this.deliverToSlot(slot, input);
  }

  async stopAll(): Promise<void> {
    for (const slot of this.activeSlots.values()) {
      slot.proc.kill('SIGTERM');
    }
    this.activeSlots.clear();
  }
}
