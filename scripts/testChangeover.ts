import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type { ChildProcess } from 'node:child_process';
import { BlueGreenRuntimeManager, type DeliveryPayload, type WorkerSlot } from '../src/deploy/runtimeManager.js';

const PRODUCT_ID = 'changeover-test';
const TEST_INPUT = (requestId: string, delayMs: number): DeliveryPayload => ({
  product_id: PRODUCT_ID,
  request_id: requestId,
  kind: 'test',
  virtual_now: '2026-01-01T00:00:00.000Z',
  payload: { delay_ms: delayMs },
});

const workerSource = `
import fs from 'node:fs';
import http from 'node:http';
const port = Number(process.env.WORKER_PORT);
const version = process.env.PRODUCT_VERSION || 'unknown';
const eventFile = process.env.TEST_EVENTS_FILE;
const server = http.createServer((req, res) => {
  if (req.url === '/healthz') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, version }));
    return;
  }
  if (req.url !== '/deliver') {
    res.writeHead(404);
    res.end();
    return;
  }
  let body = '';
  req.setEncoding('utf8');
  req.on('data', chunk => body += chunk);
  req.on('end', () => {
    const input = JSON.parse(body);
    fs.appendFileSync(eventFile, JSON.stringify({ event: 'started', version, request_id: input.request_id }) + '\\n');
    setTimeout(() => {
      if (res.destroyed) return;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ request_id: input.request_id, status: 'handled', served_by_version: version, summary: 'completed on ' + version }));
    }, Number(input.payload?.delay_ms || 0));
  });
});
server.listen(port, '127.0.0.1');
process.on('SIGTERM', () => server.close(() => process.exit(0)));
`;

function record(events: Array<Record<string, unknown>>, scenario: string, event: string, fields = {}): void {
  events.push({ scenario, event, observed_at: new Date().toISOString(), ...fields });
}

async function waitForFileEvent(filePath: string, requestId: string, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const contents = await fs.readFile(filePath, 'utf8').catch(() => '');
    if (contents.split(/\r?\n/).some((line) => line.includes(`"request_id":"${requestId}"`))) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`Timed out waiting for request ${requestId} to reach its worker`);
}

function waitForExit(child: ChildProcess, timeoutMs = 5000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.off('exit', onExit);
      reject(new Error('Worker process did not exit within the test timeout'));
    }, timeoutMs);
    const onExit = () => {
      clearTimeout(timer);
      resolve();
    };
    child.once('exit', onExit);
  });
}

async function startSlot(
  manager: BlueGreenRuntimeManager,
  workerEntryPath: string,
  eventsFile: string,
  version: string
): Promise<WorkerSlot> {
  return manager.startCandidate({
    productId: PRODUCT_ID,
    version,
    workerEntryPath,
    cwd: path.dirname(workerEntryPath),
    env: { TEST_EVENTS_FILE: eventsFile },
  });
}

async function run(): Promise<void> {
  const repoRoot = process.cwd();
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'changeover-test-'));
  const workerEntryPath = path.join(tempDir, 'worker.mjs');
  const workerEvents = path.join(tempDir, 'worker-events.jsonl');
  await fs.writeFile(workerEntryPath, workerSource, 'utf8');
  await fs.writeFile(workerEvents, '', 'utf8');

  const events: Array<Record<string, unknown>> = [];
  const managers: BlueGreenRuntimeManager[] = [];
  const slots: WorkerSlot[] = [];
  let failed: unknown;
  try {
    const manager = new BlueGreenRuntimeManager();
    managers.push(manager);
    const slotA = await startSlot(manager, workerEntryPath, workerEvents, 'v1');
    const slotB = await startSlot(manager, workerEntryPath, workerEvents, 'v2');
    slots.push(slotA, slotB);
    manager.promoteCandidate(slotA);

    const slowStartedAt = performance.now();
    const slowRequest = manager.deliver(TEST_INPUT('in-flight-v1', 600));
    await waitForFileEvent(workerEvents, 'in-flight-v1');
    assert.equal(slotA.inFlight, 1, 'slot A must have an active request before promotion');
    manager.promoteCandidate(slotB);
    record(events, 'graceful_drain', 'promoted', { from_version: 'v1', to_version: 'v2', slot_a_in_flight: slotA.inFlight });

    const freshRequest = await manager.deliver(TEST_INPUT('fresh-v2', 0));
    assert.equal(freshRequest.served_by_version, 'v2');
    assert.equal(freshRequest.status, 'handled');
    record(events, 'graceful_drain', 'fresh_request_completed', {
      served_by_version: freshRequest.served_by_version,
      status: freshRequest.status,
    });

    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(slotA.proc.exitCode, null, 'slot A must remain alive while its request is in flight');
    const slowResponse = await slowRequest;
    const slowDurationMs = performance.now() - slowStartedAt;
    assert.equal(slowResponse.served_by_version, 'v1');
    assert.equal(slowResponse.status, 'handled');
    assert.equal(slotA.inFlight, 0);
    assert.equal(slotA.proc.exitCode, null, 'slot A response must complete before its process stops');
    record(events, 'graceful_drain', 'in_flight_completed', {
      served_by_version: slowResponse.served_by_version,
      status: slowResponse.status,
      observed_duration_ms: Number(slowDurationMs.toFixed(2)),
      slot_a_in_flight: slotA.inFlight,
    });
    await waitForExit(slotA.proc);
    record(events, 'graceful_drain', 'old_slot_stopped_after_completion', {
      exit_code: slotA.proc.exitCode,
      signal_code: slotA.proc.signalCode,
    });
    await manager.stopAll();
    await waitForExit(slotB.proc);

    const drainTimeoutMs = 120;
    const timeoutManager = new BlueGreenRuntimeManager(drainTimeoutMs);
    managers.push(timeoutManager);
    const timeoutA = await startSlot(timeoutManager, workerEntryPath, workerEvents, 'v1-timeout');
    const timeoutB = await startSlot(timeoutManager, workerEntryPath, workerEvents, 'v2-timeout');
    slots.push(timeoutA, timeoutB);
    timeoutManager.promoteCandidate(timeoutA);
    const slowTimeoutRequest = timeoutManager.deliver(TEST_INPUT('in-flight-drain-timeout', 2000));
    await waitForFileEvent(workerEvents, 'in-flight-drain-timeout');
    timeoutManager.promoteCandidate(timeoutB);
    record(events, 'drain_timeout', 'promoted_with_request_in_flight', {
      drain_timeout_ms: drainTimeoutMs,
      slot_a_in_flight: timeoutA.inFlight,
    });

    let deliveryError = '';
    try {
      await slowTimeoutRequest;
    } catch (err) {
      deliveryError = err instanceof Error ? err.message : String(err);
    }
    await waitForExit(timeoutA.proc);
    assert.ok(deliveryError, 'the request must report connection closure when its worker is stopped at the drain deadline');
    record(events, 'drain_timeout', 'old_slot_stopped_at_deadline', {
      drain_timeout_ms: drainTimeoutMs,
      request_completed: false,
      observed_delivery_error: deliveryError.slice(0, 180),
      exit_code: timeoutA.proc.exitCode,
      signal_code: timeoutA.proc.signalCode,
    });
    const timeoutFresh = await timeoutManager.deliver(TEST_INPUT('fresh-after-drain-timeout', 0));
    assert.equal(timeoutFresh.served_by_version, 'v2-timeout');
    assert.equal(timeoutFresh.status, 'handled');
    record(events, 'drain_timeout', 'new_slot_remained_available', {
      served_by_version: timeoutFresh.served_by_version,
      status: timeoutFresh.status,
    });
    await timeoutManager.stopAll();
    await waitForExit(timeoutB.proc);
    record(events, 'test', 'passed');
  } catch (err) {
    failed = err;
    record(events, 'test', 'failed', {
      error: (err instanceof Error ? err.message : String(err)).slice(0, 240),
    });
  } finally {
    for (const manager of managers) await manager.stopAll();
    for (const slot of slots) {
      if (slot.proc.exitCode === null && slot.proc.signalCode === null) slot.proc.kill('SIGTERM');
    }
    await Promise.all(slots.map((slot) => waitForExit(slot.proc, 3000).catch(() => undefined)));
    const output = path.join(repoRoot, 'evidence', 'changeover-test.json');
    await fs.mkdir(path.dirname(output), { recursive: true });
    await fs.writeFile(
      output,
      `${JSON.stringify({ test: 'blue-green-changeover', events }, null, 2)}\n`,
      'utf8'
    );
    await fs.rm(tempDir, { recursive: true, force: true });
  }

  for (const event of events) console.log(JSON.stringify(event));
  if (failed) throw failed;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
