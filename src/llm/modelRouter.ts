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

const runSpendUsd = new Map<string, number>();
const killSwitchRuns = new Set<string>();

export function triggerKillSwitch(runId: string): void {
  killSwitchRuns.add(runId);
}

export function isKilled(runId: string): boolean {
  return killSwitchRuns.has(runId);
}

export function getRunSpendUsd(runId: string): number {
  return runSpendUsd.get(runId) ?? 0;
}

function estimateCostUsd(model: string, tokensIn: number, tokensOut: number): number {
  // Approximate standard rates only when gateway does not return usage cost; marked estimatedCost=true
  if (model.includes(':free') || model.includes('gemini-4-hydrogen')) {
    return 0;
  }
  return (tokensIn * 0.15 + tokensOut * 0.6) / 1_000_000;
}

function resolveEndpoint(req: LlmCallRequest): {
  kind: 'openai' | 'gemini';
  url: string;
  apiKey: string;
  model: string;
  provider: string;
} {
  const gw = req.gateway ?? {};
  const gwOpenAi = gw.openai_base_url || gw.base_url || process.env.SIMHOURS_MODEL_OPENAI_BASE_URL;
  const gwKey = gw.api_key || gw.key || process.env.SIMHOURS_MODEL_API_KEY;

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
    return {
      kind: 'openai',
      url: `${cleanBase}/chat/completions`,
      apiKey: gwKey,
      model: preferred,
      provider: 'simhours-gateway',
    };
  }

  if (req.tier === 'fast' && process.env.OPENROUTER_API_KEY) {
    return {
      kind: 'openai',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: process.env.OPENROUTER_API_KEY,
      model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      provider: 'openrouter',
    };
  }

  if (process.env.GEMINI_API_KEY) {
    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
    return {
      kind: 'gemini',
      url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`,
      apiKey: process.env.GEMINI_API_KEY,
      model,
      provider: 'gemini',
    };
  }

  if (process.env.OPENROUTER_API_KEY) {
    return {
      kind: 'openai',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      apiKey: process.env.OPENROUTER_API_KEY,
      model: 'nvidia/nemotron-3-ultra-550b-a55b:free',
      provider: 'openrouter',
    };
  }

  throw new Error('No model provider configured (missing SIMHOURS_MODEL_*, GEMINI_API_KEY, and OPENROUTER_API_KEY).');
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

  const ep = resolveEndpoint(req);
  const started = Date.now();

  if (ep.kind === 'openai') {
    const res = await fetch(ep.url, {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${ep.apiKey}`,
      },
      body: JSON.stringify({
        model: ep.model,
        temperature: req.temperature ?? 0.1,
        max_tokens: req.maxTokens ?? 1800,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Model API error (${ep.provider} ${res.status}): ${errText.slice(0, 400)}`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
    };
    const text = data.choices?.[0]?.message?.content ?? '';
    const tokensIn = data.usage?.prompt_tokens ?? 0;
    const tokensOut = data.usage?.completion_tokens ?? 0;
    const reportedCost = typeof data.usage?.cost === 'number' ? data.usage.cost : null;
    const costUsd = reportedCost ?? estimateCostUsd(ep.model, tokensIn, tokensOut);
    runSpendUsd.set(req.runId, currentSpend + costUsd);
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

  const res = await fetch(ep.url, {
    method: 'POST',
      signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: [{ text: req.user }] }],
      generationConfig: {
        temperature: req.temperature ?? 0.1,
        maxOutputTokens: req.maxTokens ?? 1800,
      },
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API error (${res.status}): ${errText.slice(0, 400)}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  };
  const text =
    data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  const tokensIn = data.usageMetadata?.promptTokenCount ?? 0;
  const tokensOut = data.usageMetadata?.candidatesTokenCount ?? 0;
  const costUsd = estimateCostUsd(ep.model, tokensIn, tokensOut);
  runSpendUsd.set(req.runId, currentSpend + costUsd);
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
