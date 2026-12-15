import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { verifySimHoursAuth, type RawBodyRequest } from './auth/simhoursAuth.js';
import {
  createFactoryMcpServer,
  type DeliveryResult,
  type HarnessRuntime,
  type OrderRecord,
} from './front-door/mcpServer.js';
import { WorldMcpClient } from './world/worldClient.js';
import { ArtifactStore } from './storage/artifacts.js';
import { ProductRepoManager } from './git/productRepo.js';
import { runDiscovery, type ProductMold } from './discovery/discoverer.js';
import { BlueGreenRuntimeManager, type WorkerSlot } from './deploy/runtimeManager.js';
import { HoldoutExaminer } from './examiner/examiner.js';
import { runTrackedStage } from './pipeline/stageLoop.js';
import { buildProductWorker } from './builder/workerBuilder.js';
import type { ModelGatewayConfig } from './llm/modelRouter.js';

const PORT = Number(process.env.PORT || 3000);
const SECRET = process.env.SIMHOURS_REGISTRATION_SECRET;
const WORKDIR = path.resolve(process.env.SIMHOURS_WORKDIR || './workdir');
const REPO_URL =
  process.env.HARNESS_REPO_URL ||
  'https://github.com/hailemichaeltesfsye-hue/trp2-week2-verified-delivery-harness';

const artifacts = new ArtifactStore(WORKDIR);
const repoManager = new ProductRepoManager(WORKDIR);
const runtimeManager = new BlueGreenRuntimeManager();
const examiner = new HoldoutExaminer(WORKDIR);

const orders = new Map<string, OrderRecord>();
const productVersions = new Map<string, number>();
const productOrderMeta = new Map<string, { runId: string; worldUrl: string; appToken: string }>();
const deliveryCache = new Map<string, DeliveryResult>();
const inFlightDeliveries = new Map<string, Promise<DeliveryResult>>();
let issueCounter = 0;

function nextIssueId(): string {
  issueCounter += 1;
  return `ISS-${String(issueCounter).padStart(3, '0')}`;
}

async function processOrderInBackground(record: OrderRecord): Promise<void> {
  const worldClient = new WorldMcpClient(record.world.mcp_url, record.world.factory_token);
  const issueId = nextIssueId();
  const repoDir = await repoManager.ensureRepo(record.product_id);
  const gateway = (record.model_gateway as ModelGatewayConfig | undefined) ?? null;

  await repoManager.createIssue(record.product_id, {
    issue_id: issueId,
    order_id: record.order_id,
    run_id: record.run_id,
    kind: record.kind,
    title: `${record.kind}: ${record.client_name} (${record.order_id})`,
    status: 'open',
    created_at: new Date().toISOString(),
  });

  const stageCtx = {
    runId: record.run_id,
    orderId: record.order_id,
    productId: record.product_id,
    issueId,
    artifacts,
    repoManager,
  };

  const nextVerNum = (productVersions.get(record.product_id) ?? 0) + 1;
  const version = `v${nextVerNum}`;
  let candidateSlot: WorkerSlot | null = null;

  try {
    // Stage 1: Analyse (Discovery -> Mold)
    record.state = 'discovering';
    record.stage = 'analyse';
    record.note = 'Running discovery with client people and synthesizing Mold.';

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

    // Stage 2: Plan
    record.state = 'building';
    record.stage = 'plan';
    record.note = `Planning implementation for ${version}.`;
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

    // Stage 3 & 4: Implement + Evaluate (with Holdout Examiner Gate & up to 2 repair iterations)
    let repairFeedback: string | undefined;
    let finalCommitSha = '';
    let gatePassed = false;

    for (let attempt = 1; attempt <= 2; attempt++) {
      record.state = 'building';
      record.stage = 'implement';
      record.note = `Implementing ${version} (attempt ${attempt}).`;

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

      candidateSlot = await runtimeManager.startCandidate({
        productId: record.product_id,
        version,
        workerEntryPath: buildRes.workerEntryPath,
        cwd: repoDir,
        env: {
          WORLD_MCP_URL: record.world.mcp_url,
          APP_TOKEN: record.world.app_token,
          PRODUCT_STATE_FILE: path.join(repoDir, 'runtime-state.json'),
          SIMHOURS_MODEL_OPENAI_BASE_URL: gateway?.openai_base_url || gateway?.base_url || process.env.SIMHOURS_MODEL_OPENAI_BASE_URL || '',
          SIMHOURS_MODEL_API_KEY: gateway?.api_key || gateway?.key || process.env.SIMHOURS_MODEL_API_KEY || '',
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

    // Blue-green atomic promotion
    record.state = 'deploying';
    record.stage = 'deploy';
    record.note = `Promoting ${version} via blue-green switch.`;
    runtimeManager.promoteCandidate(candidateSlot);
    candidateSlot = null;

    productVersions.set(record.product_id, nextVerNum);
    productOrderMeta.set(record.product_id, {
      runId: record.run_id,
      worldUrl: record.world.mcp_url,
      appToken: record.world.app_token,
    });

    const release = {
      product_id: record.product_id,
      version,
      repo_url: process.env.SIMHOURS_GIT_REMOTE || `${REPO_URL}#${record.product_id}`,
      commit_sha: finalCommitSha,
      notes: `Promoted ${version} after passing holdout examiner gate.`,
    };

    if (record.kind === 'new_product') {
      await worldClient.markBuildComplete(record.order_id, release);
    } else {
      await worldClient.reportChangeLive(record.order_id, version, finalCommitSha);
    }

    await artifacts.recordRelease({
      product_id: record.product_id,
      version,
      commit_sha: finalCommitSha,
      timestamp: new Date().toISOString(),
      run_id: record.run_id,
      order_id: record.order_id,
      kind: record.kind,
    });

    record.release = release;
    record.state = 'live';
    record.stage = 'live';
    record.note = `${version} live (${finalCommitSha.slice(0, 7)})`;
    console.log(`[order ${record.order_id}] LIVE ${version} commit=${finalCommitSha.slice(0, 7)}`);
  } catch (err) {
    if (candidateSlot) runtimeManager.discardCandidate(candidateSlot);
    record.state = 'failed';
    record.stage = 'error';
    record.note = err instanceof Error ? err.message : String(err);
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
      harnesses: ['discovery-orchestrator', 'halden-policy-compiler', 'pi-routed-llm-codegen', 'isolated-holdout-examiner'],
      models: ['google/gemini-3.5-flash-lite', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
    };
  },

  async submitOrder(input) {
    const existing = orders.get(input.order_id);
    if (existing) {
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
      ...(record.release ? { release: record.release } : {}),
    };
  },

  async deliver(input) {
    const cached = deliveryCache.get(input.request_id);
    if (cached) return cached;
    const pending = inFlightDeliveries.get(input.request_id);
    if (pending) return pending;

    const work = (async (): Promise<DeliveryResult> => {
      const started = Date.now();
      const result = await runtimeManager.deliver(input);
      deliveryCache.set(input.request_id, result);

      const meta = productOrderMeta.get(input.product_id);
      await artifacts.recordDelivery({
        timestamp: new Date().toISOString(),
        run_id: meta?.runId ?? 'unknown',
        product_id: input.product_id,
        request_id: input.request_id,
        kind: input.kind,
        virtual_now: input.virtual_now,
        served_by_version: result.served_by_version,
        status: result.status,
        latency_ms: Date.now() - started,
        summary: result.summary,
      });

      return result;
    })();

    inFlightDeliveries.set(input.request_id, work);
    try {
      return await work;
    } finally {
      inFlightDeliveries.delete(input.request_id);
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

app.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'trp2-week2-front-door' });
});

const sessions = new Map<string, StreamableHTTPServerTransport>();

async function handleMcpRequest(req: Request, res: Response): Promise<void> {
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
          onsessioninitialized: (id) => { sessions.set(id, transport); },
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

app.listen(PORT, () => {
  console.log(`[front-door] Listening on http://0.0.0.0:${PORT}/mcp`);
});
