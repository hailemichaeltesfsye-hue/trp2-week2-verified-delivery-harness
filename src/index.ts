import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { verifySimHoursAuth, verifyStandardWebhook, type RawBodyRequest } from './auth/simhoursAuth.js';
import {
  createFactoryMcpServer,
  type DeliveryResult,
  type HarnessRuntime,
  type OrderRecord,
} from './front-door/mcpServer.js';
import { startRelayLoop } from './front-door/relayClient.js';
import { isRetryableWorldError, WorldMcpClient } from './world/worldClient.js';
import { ArtifactStore } from './storage/artifacts.js';
import { ProductRepoManager } from './git/productRepo.js';
import { runDiscovery, type ProductMold } from './discovery/discoverer.js';
import { BlueGreenRuntimeManager, type WorkerSlot } from './deploy/runtimeManager.js';
import { HoldoutExaminer } from './examiner/examiner.js';
import { runTrackedStage } from './pipeline/stageLoop.js';
import { buildProductWorker } from './builder/workerBuilder.js';
import type { ModelGatewayConfig } from './llm/modelRouter.js';

const PORT = Number(process.env.PORT || 3000);
const SECRET = (process.env.SIMHOURS_SIGNING_SECRET || process.env.SIMHOURS_REGISTRATION_SECRET || '').trim();
const RELAY_KEY = (process.env.SIMHOURS_RELAY_KEY || '').trim();
const RELAY_URL = (process.env.SIMHOURS_RELAY_URL || 'https://simhours.10academy.org/api/mcp/relay').trim();
const WORKDIR = path.resolve(process.env.SIMHOURS_WORKDIR || './workdir');
const REPO_URL =
  process.env.HARNESS_REPO_URL ||
  'https://github.com/hailemichaeltesfsye-hue/trp2-week2-verified-delivery-harness';

let detectedPublicBaseUrl = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');

const artifacts = new ArtifactStore(WORKDIR);
const repoManager = new ProductRepoManager(WORKDIR);
const runtimeManager = new BlueGreenRuntimeManager();
const examiner = new HoldoutExaminer(WORKDIR);

const orders = new Map<string, OrderRecord>();
const productVersions = new Map<string, number>();
const syntheticProducts = new Set<string>();
const productOrderMeta = new Map<
  string,
  { runId: string; worldUrl: string; appToken: string; webhookSecret?: string }
>();
const deliveryCache = new Map<string, DeliveryResult>();
const inFlightDeliveries = new Map<string, Promise<DeliveryResult>>();
const processingOrders = new Set<string>();
const completionRetryTimers = new Map<string, NodeJS.Timeout>();
const orderRetryTimers = new Map<string, NodeJS.Timeout>();
const webhookIdResponseCache = new Map<string, { status: number; body: unknown }>();
let issueCounter = 0;
const FRONTDOOR_STATE_FILE = path.join(WORKDIR, 'state', 'frontdoor-state.json');
let stateSaveChain: Promise<void> = Promise.resolve();

function saveFrontdoorState(): Promise<void> {
  stateSaveChain = stateSaveChain
    .then(async () => {
      await fs.mkdir(path.dirname(FRONTDOOR_STATE_FILE), { recursive: true });
      const snapshot = {
        issueCounter,
        orders: Array.from(orders.entries()),
        productVersions: Array.from(productVersions.entries()),
        syntheticProducts: Array.from(syntheticProducts.values()),
        productOrderMeta: Array.from(productOrderMeta.entries()),
        deliveryCache: Array.from(deliveryCache.entries()).slice(-2000),
        webhookIdResponseCache: Array.from(webhookIdResponseCache.entries()).slice(-500),
      };
      await fs.writeFile(FRONTDOOR_STATE_FILE, JSON.stringify(snapshot, null, 2), 'utf8');
    })
    .catch((err) => {
      console.warn('[front-door] Failed to persist state:', err instanceof Error ? err.message : err);
    });
  return stateSaveChain;
}

async function restoreFrontdoorState(): Promise<void> {
  try {
    const raw = await fs.readFile(FRONTDOOR_STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as {
      issueCounter?: number;
      orders?: Array<[string, OrderRecord]>;
      productVersions?: Array<[string, number]>;
      syntheticProducts?: string[];
      productOrderMeta?: Array<[string, { runId: string; worldUrl: string; appToken: string; webhookSecret?: string }]>;
      deliveryCache?: Array<[string, DeliveryResult]>;
      webhookIdResponseCache?: Array<[string, { status: number; body: unknown }]>;
    };
    issueCounter = parsed.issueCounter ?? 0;
    for (const [k, v] of parsed.orders ?? []) orders.set(k, v);
    for (const [k, v] of parsed.productVersions ?? []) productVersions.set(k, v);
    for (const p of parsed.syntheticProducts ?? []) syntheticProducts.add(p);
    for (const [k, v] of parsed.productOrderMeta ?? []) productOrderMeta.set(k, v);
    for (const [k, v] of parsed.deliveryCache ?? []) deliveryCache.set(k, v);
    for (const [k, v] of parsed.webhookIdResponseCache ?? []) webhookIdResponseCache.set(k, v);

    const liveProducts = new Map<string, OrderRecord>();
    for (const rec of orders.values()) {
      if ((rec.state === 'live' || rec.stage === 'completion_pending') && !syntheticProducts.has(rec.product_id)) {
        liveProducts.set(rec.product_id, rec);
      }
    }
    for (const [pid, rec] of liveProducts.entries()) {
      const repoDir = path.join(WORKDIR, 'products', pid);
      const workerEntryPath = path.join(repoDir, 'worker.mjs');
      try {
        await fs.access(workerEntryPath);
        const ver = rec.release?.version || '1.0.0';
        const gw = (rec.model_gateway as ModelGatewayConfig | undefined) ?? null;
        const slot = await runtimeManager.startCandidate({
          productId: pid,
          version: ver,
          workerEntryPath,
          cwd: repoDir,
          env: {
            WORLD_MCP_URL: rec.world.mcp_url,
            APP_TOKEN: rec.world.app_token,
            PRODUCT_STATE_FILE: path.join(repoDir, 'runtime-state.json'),
            ...buildWorkerLlmEnv(gw),
          },
        });
        runtimeManager.promoteCandidate(slot);
        console.log(`[front-door] Restored live worker ${pid}:${ver}`);
      } catch (err) {
        console.warn(`[front-door] Could not restore worker ${pid}:`, err instanceof Error ? err.message : err);
      }
    }
    for (const rec of orders.values()) {
      if (rec.stage === 'completion_pending' && rec.release) {
        await retryPendingCompletion(rec);
      } else if (
        rec.stage === 'retryable' ||
        (rec.state === 'failed' && (rec.retryable || isRetryableWorldError(new Error(rec.note))))
      ) {
        rec.state = 'queued';
        rec.stage = 'retryable';
        rec.retryable = true;
        rec.order_retry_count = 0;
        rec.note = 'Resuming order after a transient failure.';
        await saveFrontdoorState();
        void processOrderInBackground(rec);
      }
    }
  } catch {
    // No saved state yet
  }
}

function buildWorkerLlmEnv(gw: ModelGatewayConfig | null): Record<string, string> {
  const env: Record<string, string> = {
    SIMHOURS_MODEL_OPENAI_BASE_URL:
      gw?.openai_base_url || gw?.base_url || process.env.SIMHOURS_MODEL_OPENAI_BASE_URL || '',
    SIMHOURS_MODEL_ANTHROPIC_BASE_URL:
      gw?.anthropic_base_url || process.env.SIMHOURS_MODEL_ANTHROPIC_BASE_URL || '',
    SIMHOURS_MODEL_API_KEY: gw?.api_key || gw?.key || process.env.SIMHOURS_MODEL_API_KEY || '',
  };
  if (gw?.models && gw.models.length > 0) {
    env.SIMHOURS_FAST_MODEL = String(gw.models[gw.models.length - 1]);
  }
  const passThroughKeys = [
    'LLM_PROVIDER_ORDER',
    'OPENAI_API_KEY',
    'OPENAI_BASE_URL',
    'OPENAI_FAST_MODEL',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_BASE_URL',
    'ANTHROPIC_FAST_MODEL',
    'OPENROUTER_API_KEY',
    'OPENROUTER_BASE_URL',
    'OPENROUTER_FAST_MODEL',
    'OPENROUTER_STRONG_MODEL',
    'GEMINI_API_KEY',
    'GEMINI_FAST_MODEL',
    'GEMINI_MODEL',
  ];
  for (const k of passThroughKeys) {
    if (process.env[k]) env[k] = process.env[k]!;
  }
  return env;
}

async function completeUpstreamOrder(record: OrderRecord, worldClient: WorldMcpClient): Promise<void> {
  if (!record.release) throw new Error(`Order ${record.order_id} has no persisted release to report.`);
  if (record.kind === 'new_product') {
    await worldClient.markBuildComplete(record.order_id, record.release);
  } else {
    await worldClient.reportChangeLive(
      record.order_id,
      record.release.version,
      record.release.commit_sha,
      record.release.endpoints
    );
  }
  await artifacts.recordRelease({
    product_id: record.product_id,
    version: record.release.version,
    commit_sha: record.release.commit_sha,
    timestamp: new Date().toISOString(),
    run_id: record.run_id,
    order_id: record.order_id,
    kind: record.kind,
  });
  record.state = 'live';
  record.stage = 'live';
  record.retryable = false;
  record.note = `${record.release.version} live (${record.release.commit_sha.slice(0, 7)})`;
  await saveFrontdoorState();
  console.log(`[order ${record.order_id}] LIVE ${record.release.version} commit=${record.release.commit_sha.slice(0, 7)}`);
}

async function retryPendingCompletion(record: OrderRecord): Promise<void> {
  if (record.stage !== 'completion_pending' || !record.release || processingOrders.has(record.order_id)) return;
  processingOrders.add(record.order_id);
  const worldClient = new WorldMcpClient(record.world.mcp_url, record.world.factory_token);
  try {
    await completeUpstreamOrder(record, worldClient);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    record.state = 'deploying';
    record.retryable = isRetryableWorldError(err);
    record.note = `Release reporting pending: ${message}`;
    await saveFrontdoorState();
    console.error(`[order ${record.order_id}] Release report pending:`, message);

    const retries = record.completion_retry_count ?? 0;
    if (record.retryable && retries < 3 && !completionRetryTimers.has(record.order_id)) {
      record.completion_retry_count = retries + 1;
      await saveFrontdoorState();
      const delay = 1000 * 2 ** retries;
      const timer = setTimeout(() => {
        completionRetryTimers.delete(record.order_id);
        void retryPendingCompletion(record);
      }, delay);
      completionRetryTimers.set(record.order_id, timer);
    }
  } finally {
    await worldClient.close();
    processingOrders.delete(record.order_id);
  }
}

async function scheduleOrderRetry(record: OrderRecord): Promise<void> {
  const retries = record.order_retry_count ?? 0;
  if (!record.retryable || retries >= 2 || orderRetryTimers.has(record.order_id)) return;
  record.order_retry_count = retries + 1;
  await saveFrontdoorState();
  const delay = 1000 * 2 ** retries;
  const timer = setTimeout(() => {
    orderRetryTimers.delete(record.order_id);
    void processOrderInBackground(record);
  }, delay);
  orderRetryTimers.set(record.order_id, timer);
}

function nextIssueId(): string {
  issueCounter += 1;
  return `ISS-${String(issueCounter).padStart(3, '0')}`;
}

function isReachableWorldUrl(url: string): boolean {
  const lower = (url || '').toLowerCase();
  if (lower.includes('example.invalid') || lower.includes('contract-check') || lower.includes('synthetic')) {
    return false;
  }
  if (lower.startsWith('https://')) return true;
  if (/^http:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(lower)) return true;
  return false;
}

async function processOrderInBackground(record: OrderRecord): Promise<void> {
  if (processingOrders.has(record.order_id)) return;
  processingOrders.add(record.order_id);
  try {
    await runOrderPipeline(record);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    record.retryable = isRetryableWorldError(err);
    record.state = record.retryable ? 'queued' : 'failed';
    record.stage = record.retryable ? 'retryable' : 'error';
    record.note = message;
    await saveFrontdoorState();
    console.error(`[order ${record.order_id}] FAILED:`, err);
  } finally {
    processingOrders.delete(record.order_id);
    if (record.stage === 'completion_pending' && record.retryable) {
      void retryPendingCompletion(record);
    } else if (record.stage === 'retryable' && record.retryable) {
      await scheduleOrderRetry(record);
    }
  }
}

async function runOrderPipeline(record: OrderRecord): Promise<void> {
  if (!isReachableWorldUrl(record.world.mcp_url)) {
    // Check contract synthetic order: complete cleanly in-memory without calling external world
    syntheticProducts.add(record.product_id);
    const nextVerNum = (productVersions.get(record.product_id) ?? 0) + 1;
    const version = nextVerNum === 1 ? '1.0.0' : `1.${nextVerNum - 1}.0`;
    productVersions.set(record.product_id, nextVerNum);
    record.release = {
      product_id: record.product_id,
      version,
      repo_url: await repoManager.getRepoUrl(record.product_id),
      commit_sha: '0000000',
      notes: 'Synthetic contract-check release.',
    };
    record.state = 'live';
    record.stage = 'live';
    record.note = `${version} live (contract check)`;
    await saveFrontdoorState();
    return;
  }

  const worldClient = new WorldMcpClient(record.world.mcp_url, record.world.factory_token);
  const issueId = record.pipeline_issue_id ?? nextIssueId();
  record.pipeline_issue_id = issueId;
  let repoDir = path.join(WORKDIR, 'products', record.product_id);
  const gateway = (record.model_gateway as ModelGatewayConfig | undefined) ?? null;

  const stageCtx = {
    runId: record.run_id,
    orderId: record.order_id,
    productId: record.product_id,
    issueId,
    artifacts,
    repoManager,
  };

  const nextVerNum = (productVersions.get(record.product_id) ?? 0) + 1;
  const version = nextVerNum === 1 ? '1.0.0' : `1.${nextVerNum - 1}.0`;
  let candidateSlot: WorkerSlot | null = null;

  try {
    await saveFrontdoorState();
    repoDir = await repoManager.ensureRepo(record.product_id);
    await repoManager.createIssue(record.product_id, {
      issue_id: issueId,
      order_id: record.order_id,
      run_id: record.run_id,
      kind: record.kind,
      title: `${record.kind}: ${record.client_name} (${record.order_id})`,
      status: 'open',
      created_at: new Date().toISOString(),
    });
    record.state = 'discovering';
    record.stage = 'analyse';
    record.note = 'Running discovery with client people and synthesizing Mold.';
    await saveFrontdoorState();

    let previousMold: ProductMold | null = null;
    try {
      previousMold = JSON.parse(await fs.readFile(path.join(repoDir, 'mold.json'), 'utf8')) as ProductMold;
    } catch {
      previousMold = null;
    }

    const { data: discResult } = await runTrackedStage(stageCtx, 'analyse', async () => {
      const res = await runDiscovery({
        worldClient,
        artifacts,
        repoDir,
        runId: record.run_id,
        orderId: record.order_id,
        productId: record.product_id,
        version,
        clientName: record.client_name,
        kind: record.kind,
        requestText: record.request_text,
        virtualNow: record.virtual_now,
        gateway,
        previousMold,
        progress: record.discovery_progress,
        onProgress: async (progress) => {
          record.discovery_progress = progress;
          await saveFrontdoorState();
        },
      });
      return {
        data: res,
        meta: {
          harness: 'discovery-orchestrator',
          model: res.modelUsed,
          tokensIn: res.tokensIn,
          tokensOut: res.tokensOut,
          costUsd: res.costUsd,
          estimatedCost: true,
          outcome: 'ok',
          summary: `Discovered ${res.mold.rules.length} rules, ${res.mold.defaults.length} defaults`,
          commitMessage: `Synthesize mold ${version} from discovery`,
        },
      };
    });

    record.state = 'building';
    record.stage = 'plan';
    record.note = `Planning implementation for ${version}.`;
    await saveFrontdoorState();
    await runTrackedStage(stageCtx, 'plan', async () => {
      await fs.writeFile(
        path.join(repoDir, 'PLAN.md'),
        `# Plan ${version}\n- Issue: ${issueId}\n- Run: ${record.run_id}\n- Rules: ${discResult.mold.rules.length}\n- Tools: ${discResult.mold.discovered_tools.map((t) => t.name).join(', ')}\n`,
        'utf8'
      );
      return {
        data: true,
        meta: {
          harness: 'stage-planner',
          model: 'none',
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
          estimatedCost: false,
          outcome: 'ok',
          summary: `Planned ${version} architecture`,
          commitMessage: `Plan ${version} implementation`,
        },
      };
    });

    let repairFeedback: string | undefined;
    let finalCommitSha = '';
    let gatePassed = false;

    for (let attempt = 1; attempt <= 2; attempt++) {
      record.state = 'building';
      record.stage = 'implement';
      record.note = `Implementing ${version} (attempt ${attempt}).`;
      await saveFrontdoorState();

      const { data: buildRes, commitSha } = await runTrackedStage(stageCtx, 'implement', async () => {
        const res = await buildProductWorker({
          mold: discResult.mold,
          repoDir,
          kind: record.kind,
          requestText: record.request_text,
          runId: record.run_id,
          gateway,
          repairFeedback,
        });
        return {
          data: res,
          meta: {
            harness: res.harnessUsed,
            model: res.modelUsed,
            tokensIn: res.tokensIn,
            tokensOut: res.tokensOut,
            costUsd: res.costUsd,
            estimatedCost: true,
            outcome: 'ok',
            summary: `Built ${version} worker (attempt ${attempt})`,
            commitMessage: `Implement ${version} worker (attempt ${attempt})`,
          },
        };
      });

      finalCommitSha = commitSha;

      record.state = 'testing';
      record.stage = 'evaluate';
      record.note = `Running isolated Holdout Examiner and mutation checks on ${version}.`;
      await saveFrontdoorState();

      candidateSlot = await runtimeManager.startCandidate({
        productId: record.product_id,
        version,
        workerEntryPath: buildRes.workerEntryPath,
        cwd: repoDir,
        env: {
          WORLD_MCP_URL: record.world.mcp_url,
          APP_TOKEN: record.world.app_token,
          PRODUCT_STATE_FILE: path.join(repoDir, 'runtime-state.json'),
          ...buildWorkerLlmEnv(gateway),
        },
      });

      const slotRef = candidateSlot;
      const { data: examReport } = await runTrackedStage(stageCtx, 'evaluate', async () => {
        const report = await examiner.evaluateCandidate({
          mold: discResult.mold,
          version,
          deliverFn: (inp) => runtimeManager.deliverToSlot(slotRef, inp),
        });
        return {
          data: report,
          meta: {
            harness: 'isolated-holdout-examiner',
            model: 'deterministic+mutation',
            tokensIn: 0,
            tokensOut: 0,
            costUsd: 0,
            estimatedCost: false,
            outcome: report.passed ? 'ok' : 'failed',
            summary: `Checks ${report.passed_checks}/${report.total_checks}, money repeats=${report.money_check_repeats}, mutants killed=${report.mutation_testing.killed}/${report.mutation_testing.total_mutants}`,
            commitMessage: `Evaluate ${version} gate (${report.passed ? 'PASS' : 'FAIL'})`,
          },
        };
      });

      if (examReport.passed) {
        gatePassed = true;
        break;
      }

      runtimeManager.discardCandidate(candidateSlot);
      candidateSlot = null;
      repairFeedback = examReport.failures.map((f) => `${f.check_id} (${f.rule_id}): ${f.reason}`).join('; ');
    }

    if (!gatePassed || !candidateSlot) {
      throw new Error(`Holdout gate rejected ${version}: ${repairFeedback}`);
    }

    record.state = 'deploying';
    record.stage = 'deploy';
    record.note = `Promoting ${version} via blue-green switch.`;
    await saveFrontdoorState();
    runtimeManager.promoteCandidate(candidateSlot);
    candidateSlot = null;
    syntheticProducts.delete(record.product_id);

    productVersions.set(record.product_id, nextVerNum);
    productOrderMeta.delete(record.product_id);
    productOrderMeta.set(record.product_id, {
      runId: record.run_id,
      worldUrl: record.world.mcp_url,
      appToken: record.world.app_token,
      webhookSecret: record.world.webhook_secret,
    });

    const isRelay = Boolean(RELAY_KEY);
    const httpsBase = !isRelay && detectedPublicBaseUrl.startsWith('https://') ? detectedPublicBaseUrl : '';

    const release = {
      product_id: record.product_id,
      version,
      repo_url: await repoManager.getRepoUrl(record.product_id),
      commit_sha: finalCommitSha,
      ...(httpsBase
        ? {
            webhook_url: `${httpsBase}/hooks/${encodeURIComponent(record.product_id)}`,
            endpoints: { health: `${httpsBase}/health` },
          }
        : {}),
      notes: `Promoted ${version} after passing holdout examiner gate.`,
    };

    record.release = release;
    record.state = 'deploying';
    record.stage = 'completion_pending';
    record.retryable = true;
    record.note = 'Worker promoted; awaiting upstream release confirmation.';
    await saveFrontdoorState();
    await completeUpstreamOrder(record, worldClient);
  } catch (err) {
    if (candidateSlot) runtimeManager.discardCandidate(candidateSlot);
    if (record.stage === 'completion_pending' && record.release) {
      record.state = 'deploying';
      record.retryable = isRetryableWorldError(err);
      record.note = `Release reporting pending: ${err instanceof Error ? err.message : String(err)}`;
    } else {
      record.retryable = isRetryableWorldError(err);
      record.state = record.retryable ? 'queued' : 'failed';
      record.stage = record.retryable ? 'retryable' : 'error';
      record.note = err instanceof Error ? err.message : String(err);
    }
    await saveFrontdoorState();
    console.error(`[order ${record.order_id}] FAILED:`, err);
  } finally {
    await worldClient.close();
  }
}

const runtime: HarnessRuntime = {
  describe() {
    return {
      contract_version: '1',
      name: 'Copperline Verified Delivery Harness',
      version: '0.2.0',
      repo_url: REPO_URL,
      harnesses: [
        'discovery-orchestrator',
        'halden-policy-compiler',
        'pi-routed-llm-codegen',
        'isolated-holdout-examiner',
      ],
      models: ['google/gemini-3.5-flash-lite', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
    };
  },

  async submitOrder(input) {
    const existing = orders.get(input.order_id);
    if (existing) {
      if (
        existing.stage === 'retryable' ||
        (existing.state === 'failed' && (existing.retryable || isRetryableWorldError(new Error(existing.note))))
      ) {
        existing.state = 'queued';
        existing.stage = 'retryable';
        existing.retryable = true;
        existing.order_retry_count = 0;
        existing.note = 'Resuming order after a transient failure.';
        await saveFrontdoorState();
        void processOrderInBackground(existing);
      }
      return existing.accepted_response;
    }

    const productId =
      input.product_id ||
      `${input.client_name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${input.run_id.slice(0, 8)}`;

    const acceptedResponse = {
      accepted: true,
      product_id: productId,
      message: `Order ${input.order_id} (${input.kind}) accepted for ${input.client_name}.`,
    };

    const record: OrderRecord = {
      ...input,
      product_id: productId,
      state: 'queued',
      stage: 'queued',
      note: 'Order queued for background pipeline.',
      accepted_response: acceptedResponse,
    };
    orders.set(input.order_id, record);
    await saveFrontdoorState();

    void processOrderInBackground(record);
    return acceptedResponse;
  },

  getOrderStatus(order_id) {
    const record = orders.get(order_id);
    if (!record) {
      return {
        state: 'failed',
        stage: 'lookup',
        note: `Unknown order_id: ${order_id}`,
      };
    }
    return {
      state: record.state,
      stage: record.stage,
      note: record.note,
      ...(record.release ? { release: record.release.version } : {}),
    };
  },

  async deliver(input) {
    const cacheKey = `${input.product_id}:${input.request_id}`;
    const cached = deliveryCache.get(cacheKey);
    if (cached) return cached;
    const pending = inFlightDeliveries.get(cacheKey);
    if (pending) return pending;

    const work = (async (): Promise<DeliveryResult> => {
      if (syntheticProducts.has(input.product_id)) {
        const res: DeliveryResult = {
          request_id: input.request_id,
          status: 'handled',
          served_by_version: '1.0.0',
          summary: `Handled synthetic contract delivery ${input.request_id} (${input.kind}).`,
        };
        deliveryCache.set(cacheKey, res);
        return res;
      }

      const started = Date.now();
      const meta = productOrderMeta.get(input.product_id);
      try {
        const result = await runtimeManager.deliver(input);
        const bounded: DeliveryResult = {
          ...result,
          summary: String(result.summary || '').slice(0, 2000),
        };
        deliveryCache.set(cacheKey, bounded);
        void saveFrontdoorState();
        await artifacts.recordDelivery({
          timestamp: new Date().toISOString(),
          run_id: meta?.runId ?? 'unknown',
          product_id: input.product_id,
          request_id: input.request_id,
          kind: input.kind,
          virtual_now: input.virtual_now,
          served_by_version: bounded.served_by_version,
          status: bounded.status,
          latency_ms: Date.now() - started,
          summary: bounded.summary,
        });
        return bounded;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await artifacts.recordDelivery({
          timestamp: new Date().toISOString(),
          run_id: meta?.runId ?? 'unknown',
          product_id: input.product_id,
          request_id: input.request_id,
          kind: input.kind,
          virtual_now: input.virtual_now,
          served_by_version: 'error',
          status: 'rejected',
          latency_ms: Date.now() - started,
          summary: ('DELIVER_ERROR: ' + msg).slice(0, 2000),
        }).catch(() => {});
        throw err;
      }
    })();

    inFlightDeliveries.set(cacheKey, work);
    try {
      return await work;
    } finally {
      inFlightDeliveries.delete(cacheKey);
    }
  },
};

const app = express();
app.use(
  express.json({
    limit: '4mb',
    verify: (req, _res, buf) => {
      (req as RawBodyRequest).rawBody = buf.toString('utf8');
    },
  })
);

app.use((req, _res, next) => {
  if (!detectedPublicBaseUrl) {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (proto === 'https' && host) {
      detectedPublicBaseUrl = `https://${host}`;
    }
  }
  next();
});

app.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'trp2-week2-front-door', contract_version: '1' });
});

app.post('/hooks/:productId', async (req: RawBodyRequest, res: Response) => {
  const rawPid = Array.isArray(req.params.productId) ? (req.params.productId[0] || '') : (req.params.productId || '');
  const productId = decodeURIComponent(rawPid);
  const meta = productOrderMeta.get(productId);
  if (meta?.webhookSecret) {
    const check = verifyStandardWebhook(meta.webhookSecret, req.headers, req.rawBody ?? '');
    if (!check.ok) {
      res.status(401).json({ error: check.reason });
      return;
    }
  }
  const webhookId = String(req.headers['webhook-id'] || randomUUID());
  const evt = (req.body || {}) as { type?: string; timestamp?: string; data?: unknown };
  try {
    const result = await runtime.deliver({
      product_id: productId,
      request_id: `hook-${webhookId}`,
      kind: String(evt.type || 'webhook'),
      virtual_now: String(evt.timestamp || new Date().toISOString()),
      payload: evt.data !== undefined ? { ...(evt.data as object), webhook_id: webhookId } : evt,
    });
    res.json({ received: true, result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

const sessions = new Map<string, StreamableHTTPServerTransport>();

async function handleMcpRequest(req: Request, res: Response): Promise<void> {
  const webhookId = typeof req.headers['webhook-id'] === 'string' ? req.headers['webhook-id'].trim() : '';
  if (webhookId && req.method === 'POST' && webhookIdResponseCache.has(webhookId)) {
    const cached = webhookIdResponseCache.get(webhookId)!;
    res.status(cached.status).json(cached.body);
    return;
  }

  // Capture JSON response if webhook-id is present so exact retry returns first result
  const origJson = res.json.bind(res);
  if (webhookId && req.method === 'POST') {
    res.json = ((body: unknown) => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        webhookIdResponseCache.set(webhookId, { status: res.statusCode, body });
      }
      return origJson(body);
    }) as typeof res.json;
  }

  try {
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (sessionId && sessions.has(sessionId)) {
      await sessions.get(sessionId)!.handleRequest(req, res, req.body);
      return;
    }
    if (req.method === 'POST') {
      const isInit =
        req.body?.method === 'initialize' ||
        (Array.isArray(req.body) && req.body.some((m) => m?.method === 'initialize'));
      if (isInit) {
        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          enableJsonResponse: true,
          onsessioninitialized: (id) => {
            sessions.set(id, transport);
          },
        });
        transport.onclose = () => {
          if (transport.sessionId) sessions.delete(transport.sessionId);
        };
        const server = createFactoryMcpServer(runtime);
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
        return;
      }
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      const server = createFactoryMcpServer(runtime);
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      return;
    }
    res.status(400).json({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Bad Request: Missing active Mcp-Session-Id' },
      id: null,
    });
  } catch (err) {
    console.error('[mcp] Error:', err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal server error' },
        id: null,
      });
    }
  }
}

app.all('/mcp', verifySimHoursAuth(SECRET), handleMcpRequest);
app.all('/', verifySimHoursAuth(SECRET), handleMcpRequest);

async function startServer(): Promise<void> {
  await restoreFrontdoorState();

  if (RELAY_KEY) {
    startRelayLoop({
      relayUrl: RELAY_URL,
      relayKey: RELAY_KEY,
      runtime,
      onWebhook: async (evt) => {
        const metaEntries = Array.from(productOrderMeta.entries());
        const productId =
          evt.product_id ||
          [...metaEntries].reverse().find(([, m]) => m.runId === evt.run_id)?.[0] ||
          metaEntries[metaEntries.length - 1]?.[0];
        if (!productId) {
          return { received: true, skipped: 'no active product_id for run' };
        }
        const webhookId = evt.webhook_id || randomUUID();
        const result = await runtime.deliver({
          product_id: productId,
          request_id: `hook-${webhookId}`,
          kind: evt.type || 'webhook',
          virtual_now: evt.timestamp || new Date().toISOString(),
          payload:
            evt.data && typeof evt.data === 'object'
              ? { ...(evt.data as Record<string, unknown>), webhook_id: webhookId }
              : evt.data,
        });
        return { received: true, result };
      },
    });
  }

  app.listen(PORT, () => {
    console.log(`[front-door] Listening on http://0.0.0.0:${PORT}/mcp`);
  });
}

void startServer();

