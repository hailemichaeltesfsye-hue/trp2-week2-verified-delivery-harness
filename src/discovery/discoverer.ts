import fs from 'node:fs/promises';
import path from 'node:path';
import { WorldMcpClient } from '../world/worldClient.js';
import { callRoutedModel, type ModelGatewayConfig } from '../llm/modelRouter.js';
import { ArtifactStore, type ConversationTurn } from '../storage/artifacts.js';

export interface MoldRule {
  id: string;
  summary: string;
  source: string;
}

export interface MoldDefault {
  field: string;
  chosen_default: string;
  reason: string;
  confirm_with_client: boolean;
}

export interface MoldDecision {
  topic: string;
  decision: string;
  reason: string;
}

export interface ProductMold {
  product_id: string;
  client_name: string;
  version: string;
  virtual_now: string;
  request_text: string;
  people: Array<{ person_id: string; name?: string; role?: string }>;
  discovered_tools: Array<{ name: string; description?: string; inputSchema?: unknown }>;
  rules: MoldRule[];
  defaults: MoldDefault[];
  decisions: MoldDecision[];
  raw_answers: ConversationTurn[];
}

function extractPeople(brief: Record<string, unknown>): Array<{ person_id: string; name?: string; role?: string }> {
  const raw = (brief.people ?? brief.contacts ?? brief.stakeholders ?? []) as Array<Record<string, unknown>>;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p) => ({
      person_id: String(p.person_id ?? p.id ?? p.handle ?? p.name ?? ''),
      name: p.name ? String(p.name) : undefined,
      role: p.role ? String(p.role) : p.title ? String(p.title) : undefined,
    }))
    .filter((p) => p.person_id.length > 0);
}

function buildFallbackQuestions(
  people: Array<{ person_id: string; name?: string; role?: string }>,
  kind: 'new_product' | 'change'
): Array<{ person_id: string; question: string }> {
  if (kind === 'change') {
    const first = people[0]?.person_id;
    return first
      ? [
          {
            person_id: first,
            question: 'Does this change apply only to new requests opened after the change, or also to open/pending requests? Are there any new limits, fees, or edge cases?',
          },
        ]
      : [];
  }

  const questions: Array<{ person_id: string; question: string }> = [];
  for (const person of people) {
    const roleLower = `${person.role ?? ''} ${person.name ?? ''} ${person.person_id}`.toLowerCase();
    if (roleLower.includes('ops') || roleLower.includes('operat') || roleLower.includes('head') || roleLower.includes('manager')) {
      questions.push({
        person_id: person.person_id,
        question: 'How do you measure success, what must always be handed to a person, and what are the exact escalation triggers?',
      });
    } else if (roleLower.includes('fin') || roleLower.includes('pay') || roleLower.includes('account')) {
      questions.push({
        person_id: person.person_id,
        question: 'What are all approval limits, exact thresholds (inclusive vs exclusive), fees, caps, taxes/shipping rules, and payment methods?',
      });
    } else if (roleLower.includes('it') || roleLower.includes('eng') || roleLower.includes('sys') || roleLower.includes('tech')) {
      questions.push({
        person_id: person.person_id,
        question: 'What are the delivery event kinds and payload formats, idempotency requirements, error/503 retry rules, approval channel/webhook flow, and test-mode rules?',
      });
    } else {
      questions.push({
        person_id: person.person_id,
        question: 'What are all policy rules, date/window calculations, reply tone/signature requirements, and edge cases your team handles?',
      });
    }
  }
  return questions;
}

function safeParseJson<T>(text: string): T | null {
  const cleaned = text.trim().replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

export async function runDiscovery(params: {
  worldClient: WorldMcpClient;
  artifacts: ArtifactStore;
  repoDir: string;
  runId: string;
  orderId: string;
  productId: string;
  version: string;
  clientName: string;
  kind: 'new_product' | 'change';
  requestText: string;
  virtualNow: string;
  gateway?: ModelGatewayConfig | null;
  previousMold?: ProductMold | null;
}): Promise<{ mold: ProductMold; modelUsed: string; tokensIn: number; tokensOut: number; costUsd: number }> {
  const brief = await params.worldClient.worldBrief();
  const tools = await params.worldClient.listTools();
  const people = extractPeople(brief);

  const turns: ConversationTurn[] = [];
  let modelUsed = 'deterministic-discovery-fallback';
  let tokensIn = 0;
  let tokensOut = 0;
  let costUsd = 0;

  let plannedQuestions = buildFallbackQuestions(people, params.kind);

  // Use LLM to generate sharper, domain-specific discovery questions if a model provider is available
  try {
    const planRes = await callRoutedModel({
      stage: 'discovery-plan',
      tier: 'fast',
      runId: params.runId,
      gateway: params.gateway,
      system:
        'You plan discovery questions for a software factory. Return strictly JSON: {"questions":[{"person_id":"...","question":"..."}]}. Max 12 concise, high-signal questions covering rules, thresholds, edge cases, escalation, reply format, and system/delivery errors.',
      user: JSON.stringify({
        kind: params.kind,
        client_name: params.clientName,
        request_text: params.requestText,
        brief,
        people,
        tools: tools.map((t) => ({ name: t.name, description: t.description })),
      }),
    });
    modelUsed = planRes.model;
    tokensIn += planRes.tokensIn;
    tokensOut += planRes.tokensOut;
    costUsd += planRes.costUsd;
    const parsed = safeParseJson<{ questions?: Array<{ person_id: string; question: string }> }>(planRes.text);
    if (parsed?.questions && parsed.questions.length > 0) {
      const validIds = new Set(people.map((p) => p.person_id));
      const filtered = parsed.questions.filter((q) => validIds.has(q.person_id) && q.question.trim().length > 0);
      if (filtered.length > 0) {
        plannedQuestions = filtered.slice(0, params.kind === 'change' ? 6 : 14);
      }
    }
  } catch (err) {
    console.warn('[discovery] Using deterministic question plan:', err instanceof Error ? err.message : err);
  }

  // Ask planned questions (capped safely below 60 per order)
  for (const q of plannedQuestions.slice(0, 20)) {
    try {
      const answer = await params.worldClient.worldAsk(q.person_id, q.question);
      turns.push({
        timestamp: new Date().toISOString(),
        order_id: params.orderId,
        person_id: q.person_id,
        question: q.question,
        answer,
      });
    } catch (err) {
      console.warn(`[discovery] world_ask failed for ${q.person_id}:`, err instanceof Error ? err.message : err);
    }
  }

  await params.artifacts.saveConversation(params.runId, params.orderId, params.productId, brief, turns);

  // Synthesize Mold via LLM (with deterministic fallback)
  let rules: MoldRule[] = params.previousMold?.rules ?? [];
  let defaults: MoldDefault[] = [
    {
      field: 'timezone_and_date_clock',
      chosen_default: 'Use virtual_now from each delivery/order for all date calculations (day 0 = delivery date).',
      reason: 'Required by virtual time contract; never use host wall clock.',
      confirm_with_client: false,
    },
  ];
  let decisions: MoldDecision[] = [
    {
      topic: 'logic_vs_llm_boundary',
      decision: 'Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction.',
      reason: 'Ensures 100% repeatability on routine rules and predictable low cost per delivery.',
    },
  ];

  try {
    const synthRes = await callRoutedModel({
      stage: 'discovery-mold',
      tier: 'strong',
      runId: params.runId,
      gateway: params.gateway,
      system:
        'Synthesize a software product Mold from discovery Q&A. Return strictly JSON: {"rules":[{"id":"R1","summary":"...","source":"person_id"}],"defaults":[{"field":"...","chosen_default":"...","reason":"...","confirm_with_client":true}],"decisions":[{"topic":"...","decision":"...","reason":"..."}]}. Every gap not explicitly answered MUST appear in defaults.',
      user: JSON.stringify({
        kind: params.kind,
        request_text: params.requestText,
        brief,
        turns,
        previous_mold: params.previousMold ?? null,
      }),
    });
    modelUsed = synthRes.model;
    tokensIn += synthRes.tokensIn;
    tokensOut += synthRes.tokensOut;
    costUsd += synthRes.costUsd;
    const parsed = safeParseJson<{
      rules?: MoldRule[];
      defaults?: MoldDefault[];
      decisions?: MoldDecision[];
    }>(synthRes.text);
    if (parsed?.rules && parsed.rules.length > 0) rules = parsed.rules;
    if (parsed?.defaults && parsed.defaults.length > 0) defaults = parsed.defaults;
    if (parsed?.decisions && parsed.decisions.length > 0) decisions = parsed.decisions;
  } catch (err) {
    console.warn('[discovery] Using deterministic mold synthesis:', err instanceof Error ? err.message : err);
    if (turns.length > 0) {
      rules = [
        ...rules,
        ...turns.map((t, idx) => ({
          id: `Q${idx + 1}`,
          summary: `${t.person_id}: ${JSON.stringify(t.answer)}`,
          source: t.person_id,
        })),
      ];
    }
  }

  const mold: ProductMold = {
    product_id: params.productId,
    client_name: params.clientName,
    version: params.version,
    virtual_now: params.virtualNow,
    request_text: params.requestText,
    people,
    discovered_tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
    rules,
    defaults,
    decisions,
    raw_answers: [...(params.previousMold?.raw_answers ?? []), ...turns],
  };

  await fs.mkdir(params.repoDir, { recursive: true });
  await fs.writeFile(path.join(params.repoDir, 'mold.json'), JSON.stringify(mold, null, 2), 'utf8');

  const mdLines = [
    `# Product Mold: ${params.clientName} (${params.productId})`,
    `- Version: ${params.version}`,
    `- Virtual Now: ${params.virtualNow}`,
    '',
    '## Original Request',
    params.requestText,
    '',
    '## Rules',
    ...mold.rules.map((r) => `- **${r.id}** (${r.source}): ${r.summary}`),
    '',
    '## Defaults (Unanswered Gaps Marked Explicitly)',
    ...mold.defaults.map(
      (d) => `- **[DEFAULT] ${d.field}**: ${d.chosen_default} — _Reason_: ${d.reason} (Confirm: ${d.confirm_with_client})`
    ),
    '',
    '## Architectural Decisions',
    ...mold.decisions.map((d) => `- **${d.topic}**: ${d.decision} — _Reason_: ${d.reason}`),
    '',
    '## Discovered World Services',
    ...mold.discovered_tools.map((t) => `- \`${t.name}\`: ${t.description ?? ''}`),
  ];
  await fs.writeFile(path.join(params.repoDir, 'MOLD.md'), mdLines.join('\n') + '\n', 'utf8');

  return { mold, modelUsed, tokensIn, tokensOut, costUsd };
}
