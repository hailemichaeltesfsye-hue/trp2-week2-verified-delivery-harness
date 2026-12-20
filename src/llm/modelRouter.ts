import fs from 'node:fs/promises';
import path from 'node:path';

export interface ModelGatewayConfig {
  openai_base_url?: string;
  anthropic_base_url?: string;
  base_url?: string;
  api_key?: string;
  key?: string;
  budget_usd?: number;
  models?: string[];
}

export interface LlmCallRequest {
  stage: string;
  tier: 'fast' | 'strong';
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  gateway?: ModelGatewayConfig | null;
  runId: string;
}

export interface LlmCallResult {
  text: string;
  model: string;
  provider: string;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  latencyMs: number;
  estimatedCost: boolean;
}

export class BudgetExceededError extends Error {
  constructor(runId: string, spent: number, limit: number) {
    super(`Budget guardrail triggered for run ${runId}: spent $${spent.toFixed(4)} >= limit $${limit.toFixed(4)}`);
    this.name = 'BudgetExceededError';
  }
}

interface EndpointCandidate {
  kind: 'openai' | 'anthropic' | 'gemini';
  url: string;
  apiKey: string;
  model: string;
  provider: string;
}

const runSpendUsd = new Map<string, number>();
const killSwitchRuns = new Set<string>();
let openrouterLimitedUntil = 0;

export function triggerKillSwitch(runId: string): void {
  killSwitchRuns.add(runId);
}

export function isKilled(runId: string): boolean {
  return killSwitchRuns.has(runId);
}

export function getRunSpendUsd(runId: string): number {
  return runSpendUsd.get(runId) ?? 0;
}

const MODEL_PRICING_PER_M: Array<{ match: string; input: number; output: number }> = [
  { match: ':free', input: 0, output: 0 },
  { match: 'gemini-4-hydrogen', input: 0, output: 0 },
  { match: 'gpt-4.1-nano', input: 0.1, output: 0.4 },
  { match: 'gpt-4.1-mini', input: 0.4, output: 1.6 },
  { match: 'gpt-4.1', input: 2.0, output: 8.0 },
  { match: 'gpt-4o-mini', input: 0.15, output: 0.6 },
  { match: 'gpt-4o', input: 2.5, output: 10.0 },
  { match: 'claude-haiku-4-5', input: 1.0, output: 5.0 },
  { match: 'claude-3-5-haiku', input: 0.8, output: 4.0 },
  { match: 'claude-sonnet-4', input: 3.0, output: 15.0 },
  { match: 'claude-3-7-sonnet', input: 3.0, output: 15.0 },
  { match: 'gemini-3.5-flash-lite', input: 0.1, output: 0.4 },
  { match: 'gemini-3.5-flash', input: 0.3, output: 2.5 },
  { match: 'gemini-3-flash', input: 0.5, output: 3.0 },
  { match: 'gemini-2.5-flash-lite', input: 0.1, output: 0.4 },
  { match: 'gemini-2.5-flash', input: 0.3, output: 2.5 },
  { match: 'gemini-2.5-pro', input: 1.25, output: 10.0 },
];

function estimateCostUsd(model: string, tokensIn: number, tokensOut: number): number {
  const lower = model.toLowerCase();
  for (const row of MODEL_PRICING_PER_M) {
    if (lower.includes(row.match)) {
      return (tokensIn * row.input + tokensOut * row.output) / 1_000_000;
    }
  }
  return (tokensIn * 0.5 + tokensOut * 2.0) / 1_000_000;
}

async function logRoutingSwitch(entry: Record<string, unknown>): Promise<void> {
  try {
    const workdir = path.resolve(process.env.SIMHOURS_WORKDIR || './workdir');
    const dir = path.join(workdir, 'ledger');
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(path.join(dir, 'routing-switches.jsonl'), JSON.stringify(entry) + '\n', 'utf8');
  } catch (err) {
    console.warn(
      '[router] Could not persist routing switch:',
      err instanceof Error ? err.message.slice(0, 160) : String(err).slice(0, 160)
    );
  }
}

function redactRoutingReason(message: string): string {
  return message
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED]')
    .replace(/swanrun\.v1\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/whsec_[A-Za-z0-9+/=]+/g, '[REDACTED_SECRET]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_SECRET]')
    .replace(/sk-(?:ant-|proj-|or-v1-)?[A-Za-z0-9_-]{16,}/g, '[REDACTED_SECRET]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_SECRET]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_SECRET]')
    .replace(/([?&](?:key|token|access_token|api_key)=)[^&\s]+/gi, '$1[REDACTED]')
    .replace(/\b(api[_-]?key|token|secret|password)\b\s*[:=]\s*[^\s,;}]+/gi, '$1=[REDACTED]')
    .replace(/\s+/g, ' ')
    .slice(0, 200);
}

function resolveProviderOrder(): string[] {
  const raw = (process.env.LLM_PROVIDER_ORDER || '').trim();
  if (raw) {
    return Array.from(
      new Set(
        raw
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      )
    );
  }
  const hasPaidOpenRouter = Boolean(
    process.env.OPENROUTER_STRONG_MODEL?.trim() || process.env.OPENROUTER_FAST_MODEL?.trim()
  );
  return hasPaidOpenRouter
    ? ['gateway', 'anthropic', 'openai', 'openrouter', 'gemini']
    : ['gateway', 'anthropic', 'openai', 'gemini', 'openrouter'];
}

function resolveCandidates(req: LlmCallRequest): EndpointCandidate[] {
  const candidates: EndpointCandidate[] = [];
  const gw = req.gateway ?? {};
  const gwOpenAi = gw.openai_base_url || gw.base_url || process.env.SIMHOURS_MODEL_OPENAI_BASE_URL;
  const gwAnthropic = gw.anthropic_base_url || process.env.SIMHOURS_MODEL_ANTHROPIC_BASE_URL;
  const gwKey = gw.api_key || gw.key || process.env.SIMHOURS_MODEL_API_KEY;

  const byProvider: Record<string, EndpointCandidate[]> = {
    gateway: [],
    anthropic: [],
    openai: [],
    openrouter: [],
    gemini: [],
  };

  if (gwOpenAi && gwKey) {
    const cleanBase = gwOpenAi.replace(/\/+$/, '');
    const preferred =
      gw.models && gw.models.length > 0
        ? req.tier === 'strong'
          ? gw.models[0]
          : gw.models[gw.models.length - 1]
        : req.tier === 'strong'
          ? process.env.SIMHOURS_STRONG_MODEL || 'gpt-4o-mini'
          : process.env.SIMHOURS_FAST_MODEL || 'gpt-4o-mini';
    byProvider.gateway.push({
      kind: 'openai',
      url: `${cleanBase}/chat/completions`,
      apiKey: gwKey,
      model: preferred,
      provider: 'simhours-openai-gateway',
    });
  }

  if (gwAnthropic && gwKey) {
    const cleanBase = gwAnthropic.replace(/\/+$/, '').replace(/\/v1$/, '');
    byProvider.gateway.push({
      kind: 'anthropic',
      url: `${cleanBase}/v1/messages`,
      apiKey: gwKey,
      model: process.env.SIMHOURS_ANTHROPIC_MODEL || 'claude-3-5-haiku-latest',
      provider: 'simhours-anthropic-gateway',
    });
  }

  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    const cleanBase = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com')
      .trim()
      .replace(/\/+$/, '')
      .replace(/\/v1$/, '');
    const model =
      req.tier === 'strong'
        ? process.env.ANTHROPIC_STRONG_MODEL?.trim() || 'claude-sonnet-4-20250514'
        : process.env.ANTHROPIC_FAST_MODEL?.trim() || 'claude-haiku-4-5-20251001';
    byProvider.anthropic.push({
      kind: 'anthropic',
      url: `${cleanBase}/v1/messages`,
      apiKey: process.env.ANTHROPIC_API_KEY.trim(),
      model,
      provider: 'anthropic',
    });
  }

  if (process.env.OPENAI_API_KEY?.trim()) {
    const cleanBase = (process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').trim().replace(/\/+$/, '');
    const model =
      req.tier === 'strong'
        ? process.env.OPENAI_STRONG_MODEL?.trim() || 'gpt-4.1'
        : process.env.OPENAI_FAST_MODEL?.trim() || 'gpt-4.1-mini';
    byProvider.openai.push({
      kind: 'openai',
      url: `${cleanBase}/chat/completions`,
      apiKey: process.env.OPENAI_API_KEY.trim(),
      model,
      provider: 'openai',
    });
  }

  if (process.env.OPENROUTER_API_KEY?.trim() && Date.now() > openrouterLimitedUntil) {
    const cleanBase = (process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1').trim().replace(/\/+$/, '');
    const defaultFree = 'nvidia/nemotron-3-ultra-550b-a55b:free';
    const strongModel = process.env.OPENROUTER_STRONG_MODEL?.trim();
    const fastModel = process.env.OPENROUTER_FAST_MODEL?.trim();
    const primaryModel =
      req.tier === 'strong' ? strongModel || fastModel || defaultFree : fastModel || strongModel || defaultFree;
    byProvider.openrouter.push({
      kind: 'openai',
      url: `${cleanBase}/chat/completions`,
      apiKey: process.env.OPENROUTER_API_KEY.trim(),
      model: primaryModel,
      provider: 'openrouter',
    });
    if (req.tier === 'strong') {
      for (const fallbackStrong of ['openai/gpt-4.1', 'anthropic/claude-sonnet-4.6']) {
        if (fallbackStrong !== primaryModel && fallbackStrong !== defaultFree) {
          byProvider.openrouter.push({
            kind: 'openai',
            url: `${cleanBase}/chat/completions`,
            apiKey: process.env.OPENROUTER_API_KEY.trim(),
            model: fallbackStrong,
            provider: 'openrouter',
          });
        }
      }
    }
    if (primaryModel !== defaultFree) {
      byProvider.openrouter.push({
        kind: 'openai',
        url: `${cleanBase}/chat/completions`,
        apiKey: process.env.OPENROUTER_API_KEY.trim(),
        model: defaultFree,
        provider: 'openrouter',
      });
    }
  }

  if (process.env.GEMINI_API_KEY?.trim()) {
    const tierGemini =
      req.tier === 'strong'
        ? process.env.GEMINI_STRONG_MODEL?.trim()
        : process.env.GEMINI_FAST_MODEL?.trim();
    const envGemini =
      process.env.GEMINI_MODEL && !process.env.GEMINI_MODEL.startsWith('gemini-2.')
        ? process.env.GEMINI_MODEL.trim()
        : 'gemini-3.5-flash-lite';
    const geminiModels = Array.from(
      new Set(
        [tierGemini, envGemini, 'gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-3.5-flash'].filter(
          (m): m is string => Boolean(m)
        )
      )
    );
    for (const gm of geminiModels) {
      byProvider.gemini.push({
        kind: 'gemini',
        url: `https://generativelanguage.googleapis.com/v1beta/models/${gm}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY.trim())}`,
        apiKey: process.env.GEMINI_API_KEY.trim(),
        model: gm,
        provider: 'gemini',
      });
    }
  }

  for (const p of resolveProviderOrder()) {
    if (byProvider[p]) candidates.push(...byProvider[p]);
  }

  return candidates;
}

async function invokeCandidate(ep: EndpointCandidate, req: LlmCallRequest): Promise<LlmCallResult> {
  const started = Date.now();

  const timeoutMs = req.stage.startsWith('implement')
    ? 240000
    : req.stage === 'discovery-mold'
      ? 120000
      : /^(?:discovery|analyse|plan|evaluate)/.test(req.stage)
        ? 60000
        : 20000;
  const isDiscoveryStage = req.stage === 'discovery-mold' || req.stage === 'discovery-plan';
  const openAiMaxTokens = req.maxTokens ?? (isDiscoveryStage ? 8192 : 1800);
  const geminiMaxTokens = req.maxTokens ?? (isDiscoveryStage ? 16384 : 4096);

  if (ep.kind === 'openai') {
    const bodyObj: Record<string, unknown> = {
      model: ep.model,
      temperature: req.temperature ?? 0.1,
      max_tokens: openAiMaxTokens,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user },
      ],
    };
    if (ep.provider === 'openrouter' && ep.model.includes('claude-sonnet-4')) {
      bodyObj.reasoning = { effort: 'low' };
    }
    const res = await fetch(ep.url, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ep.apiKey}`,
      },
      body: JSON.stringify(bodyObj),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Model API error (${ep.provider} ${res.status}): ${errText.slice(0, 400)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
    };
    if (data.choices?.[0]?.finish_reason === 'length') throw new Error(`Truncated output (${ep.model}): finish_reason=length`);
    const text = data.choices?.[0]?.message?.content ?? '';
    const tokensIn = data.usage?.prompt_tokens ?? 0;
    const tokensOut = data.usage?.completion_tokens ?? 0;
    const reportedCost = typeof data.usage?.cost === 'number' ? data.usage.cost : null;
    const costUsd = reportedCost ?? estimateCostUsd(ep.model, tokensIn, tokensOut);
    return {
      text,
      model: ep.model,
      provider: ep.provider,
      tokensIn,
      tokensOut,
      costUsd,
      latencyMs: Date.now() - started,
      estimatedCost: reportedCost === null,
    };
  }

  if (ep.kind === 'anthropic') {
    const res = await fetch(ep.url, {
      method: 'POST',
      signal: AbortSignal.timeout(Math.max(timeoutMs, 20000)),
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': ep.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: ep.model,
        max_tokens: openAiMaxTokens,
        temperature: req.temperature ?? 0.1,
        system: req.system,
        messages: [{ role: 'user', content: req.user }],
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Anthropic API error (${ep.provider} ${res.status}): ${errText.slice(0, 400)}`);
    }
    const data = (await res.json()) as {
      content?: Array<{ type?: string; text?: string }>;
      stop_reason?: string;
      usage?: { input_tokens?: number; output_tokens?: number };
    };
    if (data.stop_reason === 'max_tokens') throw new Error(`Truncated output (${ep.model}): stop_reason=max_tokens`);
    const text = data.content?.map((c) => c.text ?? '').join('') ?? '';
    const tokensIn = data.usage?.input_tokens ?? 0;
    const tokensOut = data.usage?.output_tokens ?? 0;
    const costUsd = estimateCostUsd(ep.model, tokensIn, tokensOut);
    return {
      text,
      model: ep.model,
      provider: ep.provider,
      tokensIn,
      tokensOut,
      costUsd,
      latencyMs: Date.now() - started,
      estimatedCost: true,
    };
  }

  let res: Response | null = null;
  let lastErrText = '';
  let useThinkingConfig = ep.model.includes('2.5') || ep.model.includes('3');
  const thinkingBudget = req.stage.startsWith('implement') ? 2048 : 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const generationConfig: Record<string, unknown> = {
      temperature: req.temperature ?? 0.1,
      maxOutputTokens: geminiMaxTokens,
    };
    if (useThinkingConfig) {
      generationConfig.thinkingConfig = { thinkingBudget };
    }
    res = await fetch(ep.url, {
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: req.system }] },
        contents: [{ role: 'user', parts: [{ text: req.user }] }],
        generationConfig,
      }),
    });
    if (res.ok) break;
    lastErrText = await res.text();
    if (res.status === 400 && useThinkingConfig) {
      useThinkingConfig = false;
      continue;
    }
    if ((res.status === 503 || res.status === 502) && attempt < 3) {
      await new Promise((r) => setTimeout(r, 1100 * attempt));
      continue;
    }
    throw new Error(`Gemini API error (${res.status}): ${lastErrText.slice(0, 400)}`);
  }
  if (!res || !res.ok) {
    throw new Error(`Gemini API error: ${lastErrText.slice(0, 400)}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  };
  const finish = data.candidates?.[0]?.finishReason;
  console.log(`[router] ${ep.model} ${req.stage} finishReason=${finish} out=${data.usageMetadata?.candidatesTokenCount} thoughts=${data.usageMetadata?.thoughtsTokenCount}`);
  if (finish !== 'STOP') throw new Error(`Incomplete output (${ep.model}): finishReason=${finish}`);
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  const tokensIn = data.usageMetadata?.promptTokenCount ?? 0;
  const thoughtsOut = data.usageMetadata?.thoughtsTokenCount ?? 0;
  const tokensOut = (data.usageMetadata?.candidatesTokenCount ?? 0) + thoughtsOut;
  const costUsd = estimateCostUsd(ep.model, tokensIn, tokensOut);
  return {
    text,
    model: ep.model,
    provider: ep.provider,
    tokensIn,
    tokensOut,
    costUsd,
    latencyMs: Date.now() - started,
    estimatedCost: true,
  };
}

export async function callRoutedModel(req: LlmCallRequest): Promise<LlmCallResult> {
  if (killSwitchRuns.has(req.runId)) {
    throw new Error(`Kill switch active for run ${req.runId}`);
  }

  const budgetLimit =
    req.gateway?.budget_usd ??
    (process.env.SIMHOURS_BUDGET_USD ? Number(process.env.SIMHOURS_BUDGET_USD) : 5.0);
  const currentSpend = getRunSpendUsd(req.runId);
  if (Number.isFinite(budgetLimit) && currentSpend >= budgetLimit) {
    throw new BudgetExceededError(req.runId, currentSpend, budgetLimit);
  }

  const candidates = resolveCandidates(req);
  if (candidates.length === 0) {
    throw new Error('No model provider configured (missing SIMHOURS_MODEL_*, ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY, and GEMINI_API_KEY).');
  }

  let lastError: unknown;
  let lastAttemptDurationMs: number | null = null;
  for (let i = 0; i < candidates.length; i++) {
    const ep = candidates[i];
    const attemptStartedAt = Date.now();
    try {
      const result = await invokeCandidate(ep, req);
      runSpendUsd.set(req.runId, currentSpend + result.costUsd);
      if (i > 0) {
        const reason = lastError instanceof Error ? lastError.message : String(lastError);
        await logRoutingSwitch({
          timestamp: new Date().toISOString(),
          run_id: req.runId,
          stage: req.stage,
          fromModel: candidates[i - 1].model,
          toModel: ep.model,
          reason: redactRoutingReason(reason),
          beforeCostUsd: null,
          afterCostUsd: result.costUsd,
          beforeDurationMs: lastAttemptDurationMs,
          afterDurationMs: result.latencyMs,
          from_provider: candidates[i - 1].provider,
          from_model: candidates[i - 1].model,
          to_provider: ep.provider,
          to_model: ep.model,
          effect: `Succeeded in ${result.latencyMs}ms`,
        });
      }
      return result;
    } catch (err) {
      lastError = err;
      lastAttemptDurationMs = Date.now() - attemptStartedAt;
      const msg = err instanceof Error ? err.message : String(err);
      if (ep.provider === 'openrouter' && msg.includes('429')) {
        openrouterLimitedUntil = Date.now() + 10 * 60_000;
      }
      console.warn(`[router] ${ep.provider}/${ep.model} failed on ${req.stage}:`, msg.slice(0, 160));
    }
  }
  throw lastError;
}
