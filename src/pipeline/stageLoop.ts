import { ArtifactStore } from '../storage/artifacts.js';
import { ProductRepoManager } from '../git/productRepo.js';

export interface StageContext {
  runId: string;
  orderId: string;
  productId: string;
  issueId: string;
  artifacts: ArtifactStore;
  repoManager: ProductRepoManager;
}

export interface StageOutcome {
  harness: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  estimatedCost: boolean;
  outcome: 'ok' | 'failed' | 'skipped';
  summary: string;
  commitMessage: string;
}

export async function runTrackedStage<T>(
  ctx: StageContext,
  stage: string,
  fn: () => Promise<{ data: T; meta: StageOutcome }>
): Promise<{ data: T; commitSha: string }> {
  const started = Date.now();
  try {
    const { data, meta } = await fn();
    const commitSha = await ctx.repoManager.commitStage({
      productId: ctx.productId,
      issueId: ctx.issueId,
      runId: ctx.runId,
      stage,
      summary: meta.commitMessage,
    });

    await ctx.artifacts.recordLedger({
      timestamp: new Date().toISOString(),
      run_id: ctx.runId,
      order_id: ctx.orderId,
      product_id: ctx.productId,
      stage,
      harness: meta.harness,
      model: meta.model,
      tokens_in: meta.tokensIn,
      tokens_out: meta.tokensOut,
      cost_usd: meta.costUsd,
      estimated_cost: meta.estimatedCost,
      duration_ms: Date.now() - started,
      outcome: meta.outcome,
      commit_sha: commitSha,
      issue_id: ctx.issueId,
      note: meta.summary,
    });

    return { data, commitSha };
  } catch (err) {
    await ctx.artifacts.recordLedger({
      timestamp: new Date().toISOString(),
      run_id: ctx.runId,
      order_id: ctx.orderId,
      product_id: ctx.productId,
      stage,
      harness: 'pipeline-runner',
      model: 'none',
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
      estimated_cost: false,
      duration_ms: Date.now() - started,
      outcome: 'failed',
      commit_sha: 'none',
      issue_id: ctx.issueId,
      note: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }
}
