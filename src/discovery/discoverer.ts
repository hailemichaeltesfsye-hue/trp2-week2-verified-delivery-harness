import fs from 'node:fs/promises';
import path from 'node:path';
import { isWorldAuthenticationError, WorldMcpClient } from '../world/worldClient.js';
import { callRoutedModel, type ModelGatewayConfig } from '../llm/modelRouter.js';
import { ArtifactStore, type ConversationTurn } from '../storage/artifacts.js';

export interface MoldSourceRef {
  file: string;
  turn_index: number;
  speaker_or_tool: string;
  excerpt: string;
}

export type MoldSourceOrigin = 'discovered' | 'default_fallback' | 'unmatched';

export interface MoldRule {
  id: string;
  summary: string;
  source: string;
  source_ref: MoldSourceRef | null;
  origin: MoldSourceOrigin;
}

export interface MoldDefault {
  field: string;
  chosen_default: string;
  reason: string;
  confirm_with_client: boolean;
  source_ref: MoldSourceRef | null;
  origin: MoldSourceOrigin;
}

export interface MoldDecision {
  topic: string;
  decision: string;
  reason: string;
  source_ref: MoldSourceRef | null;
  origin: MoldSourceOrigin;
}

export interface ProductMold {
  product_id: string;
  client_name: string;
  version: string;
  virtual_now: string;
  request_text: string;
  money_in_cents?: boolean;
  policy_pages?: Array<{ title: string; content: unknown }>;
  people: Array<{ person_id: string; name?: string; role?: string; suggested_questions?: string[] }>;
  discovered_tools: Array<{ name: string; description?: string; inputSchema?: unknown }>;
  rules: MoldRule[];
  defaults: MoldDefault[];
  decisions: MoldDecision[];
  raw_answers: ConversationTurn[];
}

function unwrapWorldPayload(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const rec = val as Record<string, unknown>;
    if (rec.data && typeof rec.data === 'object' && !Array.isArray(rec.data)) {
      return rec.data as Record<string, unknown>;
    }
    return rec;
  }
  return {};
}

function extractPeople(
  brief: Record<string, unknown>
): Array<{ person_id: string; name?: string; role?: string; suggested_questions?: string[] }> {
  const root = unwrapWorldPayload(brief);
  const raw = (root.personas ??
    root.people ??
    root.contacts ??
    root.stakeholders ??
    brief.personas ??
    brief.people ??
    []) as Array<Record<string, unknown>>;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((p) => ({
      person_id: String(p.id ?? p.person_id ?? p.handle ?? p.name ?? ''),
      name: p.display_name ? String(p.display_name) : p.name ? String(p.name) : undefined,
      role: p.role ? String(p.role) : p.title ? String(p.title) : undefined,
      suggested_questions: Array.isArray(p.suggested_questions)
        ? p.suggested_questions.map((q) => String(q))
        : undefined,
    }))
    .filter((p) => p.person_id.length > 0);
}

function buildFallbackQuestions(
  people: Array<{ person_id: string; name?: string; role?: string; suggested_questions?: string[] }>,
  kind: 'new_product' | 'change'
): Array<{ person_id: string; question: string }> {
  const questions: Array<{ person_id: string; question: string }> = [];

  if (kind === 'change') {
    for (const p of people) {
      questions.push(
        {
          person_id: p.person_id,
          question:
            'What exact rules, thresholds, cutoffs, or scheduled behaviors change in this update, what is the effective timestamp/condition, and does it apply to already-open/pending items or only new ones?',
        },
        {
          person_id: p.person_id,
          question:
            'Are any tool arguments, approval limits, escalation paths, or policy pages updated or unchanged under this change order?',
        },
        {
          person_id: p.person_id,
          question:
            'Which record flags and eligibility fields (final_sale, gift_card, delivered_at, refund window, item eligibility, item/line pricing) are returned or must be checked, and how do strict > versus inclusive >= thresholds and dual approvals interact?',
        },
        {
          person_id: p.person_id,
          question:
            'For duplicate or merged tickets, exactly which order_id/week/box scope qualifies them as duplicates, and which fields must remain separate for customer-wide searches?',
        }
      );
    }
    return questions;
  }

  for (const person of people) {
    if (person.suggested_questions) {
      for (const sq of person.suggested_questions) {
        questions.push({ person_id: person.person_id, question: sq.slice(0, 480) });
      }
    }
    const roleLower = `${person.role ?? ''} ${person.name ?? ''} ${person.person_id}`.toLowerCase();
    if (roleLower.includes('ops') || roleLower.includes('operat') || roleLower.includes('head') || roleLower.includes('manager') || roleLower.includes('lead') || roleLower.includes('director')) {
      questions.push(
        {
          person_id: person.person_id,
          question: 'How do you measure success, what are the exact business rules, cutoffs, deadlines, and timezone rules (using virtual_now), and what must always be handed to a human?',
        },
        {
          person_id: person.person_id,
          question: 'What edge cases exist for safety/allergen/privacy incidents, VIP or special/office accounts, missing identifiers, or repeat/duplicate tickets (and should duplicates be merged)?',
        },
        {
          person_id: person.person_id,
          question: 'What are ALL delivery event kinds (ticket.created, approval.decided, schedule.*), their exact payload fields, and any outdated public policy pages we should ignore?',
        }
      );
    } else if (roleLower.includes('fin') || roleLower.includes('pay') || roleLower.includes('account') || roleLower.includes('billing')) {
      questions.push(
        {
          person_id: person.person_id,
          question: 'What are all approval limits (inclusive vs exclusive), exact teamchat channel names (with or without #), refund/credit/fee/proration rules, and money units (minor units vs whole units)?',
        },
        {
          person_id: person.person_id,
          question: 'Are there caps, payment-method/subscription billing rules, office/corporate/VIP approval rules, or required customer evidence (such as photos) before moving money?',
        },
        {
          person_id: person.person_id,
          question: 'How should refund/credit amounts be looked up or calculated per item/line/order, and how do approval.decided webhooks and refund.settled events arrive?',
        }
      );
    } else if (roleLower.includes('it') || roleLower.includes('eng') || roleLower.includes('sys') || roleLower.includes('tech') || roleLower.includes('dev')) {
      questions.push(
        {
          person_id: person.person_id,
          question: 'What are ALL delivery event kinds (including ticket.created, approval.decided, and any non-customer schedule.* jobs), their payload shapes, and idempotency_key requirements?',
        },
        {
          person_id: person.person_id,
          question: 'What transient tool/API errors (e.g. 503), duplicate events, merged/related records, and prompt-injection defenses must the worker handle?',
        },
        {
          person_id: person.person_id,
          question: 'How do search/cutoff/order/subscription tools format their JSON responses (arrays vs keyed objects, timezones, minor units), and what channel name format does teamchat expect?',
        }
      );
    } else if (roleLower.includes('kitchen') || roleLower.includes('fulfil') || roleLower.includes('prep') || roleLower.includes('pack') || roleLower.includes('supply') || roleLower.includes('chef')) {
      questions.push(
        {
          person_id: person.person_id,
          question: 'What are the exact packing/fulfillment cutoffs per delivery day (and timezone), what happens after cutoff, and how does the cutoffs tool format its output?',
        },
        {
          person_id: person.person_id,
          question: 'What allergen/dietary safety checks, meal swap/substitution rules, and scheduled batch jobs (e.g. schedule.* packing reports) apply?',
        },
        {
          person_id: person.person_id,
          question: 'Which tools must be called for box/order modifications, holds, skips, pauses, swaps, or weekly reports, and are any public policy pages out of date?',
        }
      );
    } else {
      questions.push(
        {
          person_id: person.person_id,
          question: 'What are the exact day/time cutoffs, eligibility windows, escalation triggers (safety/allergen/privacy/VIP/office accounts), and approval channel/threshold rules in your area?',
        },
        {
          person_id: person.person_id,
          question: 'How should customer/team replies be formatted, signed, or cite policies, and how should duplicate tickets or missing order/subscription IDs be handled?',
        },
        {
          person_id: person.person_id,
          question: 'Are there scheduled jobs (schedule.*), outdated policy pages, or special payload fields on ticket.created / approval.decided that we must handle?',
        },
        {
          person_id: person.person_id,
          question: 'Do discovered tools expose final_sale, gift_card, delivered_at, return/refund windows, item eligibility, item/line/unit pricing, or flags that distinguish partial-item from whole-order refunds?',
        },
        {
          person_id: person.person_id,
          question: 'When approval rules overlap, what is the dual-approval precedence, exact strict > versus inclusive >= boundary, and the only order_id/week/box scope that permits ticket merging?',
        }
      );
    }
  }
  return questions;
}

function inferMoneyInCents(params: {
  tools: Array<{ name: string; description?: string; inputSchema?: unknown }>;
  brief: Record<string, unknown>;
  policyPages: Array<{ title: string; content: unknown }>;
  turns: ConversationTurn[];
  requestText: string;
  previousMoneyInCents?: boolean;
}): { value: boolean; explicit: boolean; reason: string } {
  const schemaText = JSON.stringify(params.tools).toLowerCase();
  const minorUnitsPattern = /\bminor[\s_-]*units?\b|\b(cent|cents|pence)\b|_cents\b/;
  const hasCentsInSchema = minorUnitsPattern.test(schemaText);
  const hasWholeInSchema = /_usd|_eur|amount_usd|price_usd|value_usd|whole[\s_-]*(?:dollars|euros|units)/.test(schemaText);

  const qaText = JSON.stringify({
    requestText: params.requestText,
    brief: params.brief,
    policyPages: params.policyPages,
    answers: params.turns.map((t) => t.answer),
  }).toLowerCase();

  const explicitNotCents = /not\s+in\s+(?:cents|minor[\s_-]*units?)|whole\s+(?:dollars|euros|units)|decimal\s+(?:dollars|euros)/.test(qaText);
  const explicitCents =
    !explicitNotCents &&
    (/\bin\s+(?:cents|pence|minor[\s_-]*units?)\b|\binteger\s+(?:cents|minor[\s_-]*units?)\b|\beuro\s+cents\b|\bus\s+cents\b/.test(qaText) ||
      minorUnitsPattern.test(qaText));

  if (hasCentsInSchema && !hasWholeInSchema) {
    return { value: true, explicit: true, reason: 'Inferred true from tool schemas/descriptions referencing minor units / cents / pence.' };
  }
  if (hasWholeInSchema && !hasCentsInSchema) {
    return { value: false, explicit: true, reason: 'Inferred false from tool input schemas referencing *_usd / *_eur / whole units.' };
  }
  if (explicitCents && !explicitNotCents) {
    return { value: true, explicit: true, reason: 'Inferred true from policy pages / discovery Q&A mentioning cents, pence, or minor units.' };
  }
  if (explicitNotCents) {
    return { value: false, explicit: true, reason: 'Inferred false from policy pages / discovery Q&A specifying whole currency units.' };
  }
  if (params.previousMoneyInCents !== undefined) {
    return {
      value: params.previousMoneyInCents,
      explicit: true,
      reason: `Preserved money_in_cents=${params.previousMoneyInCents} from previous mold.`,
    };
  }
  return {
    value: false,
    explicit: false,
    reason: 'No explicit cents vs whole-unit indicator in schemas or discovery Q&A; defaulted to false (verify per tool response fields).',
  };
}

function mergeByKey<T>(prev: T[], next: T[], getKey: (item: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of prev) {
    const k = getKey(item);
    if (k) map.set(k, item);
  }
  for (const item of next) {
    const k = getKey(item);
    if (k) map.set(k, item);
  }
  return Array.from(map.values());
}

function exactConversationSource(
  candidates: string[],
  turns: ConversationTurn[],
  file: string
): MoldSourceRef | null {
  for (let turnIndex = 0; turnIndex < turns.length; turnIndex += 1) {
    const turn = turns[turnIndex];
    const excerpts = [turn.question, ...collectTextValues(turn.answer)];
    for (const candidate of candidates) {
      if (!candidate.trim()) continue;
      const excerpt = excerpts.find((text) => text.includes(candidate));
      if (excerpt) {
        return {
          file,
          turn_index: turnIndex,
          speaker_or_tool: turn.person_id,
          excerpt: candidate,
        };
      }
    }
  }
  return null;
}

function collectTextValues(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(collectTextValues);
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).flatMap(collectTextValues);
  }
  return [];
}

function addMoldProvenance(
  mold: Pick<ProductMold, 'rules' | 'defaults' | 'decisions'>,
  turns: ConversationTurn[],
  file: string
): void {
  for (const rule of mold.rules) {
    const sourceRef = exactConversationSource([rule.summary], turns, file);
    rule.source_ref = sourceRef ?? rule.source_ref ?? null;
    rule.origin = sourceRef ? 'discovered' : rule.origin ?? 'unmatched';
  }
  for (const item of mold.defaults) {
    const sourceRef = exactConversationSource([item.chosen_default, item.reason], turns, file);
    item.source_ref = sourceRef ?? item.source_ref ?? null;
    item.origin = sourceRef ? 'discovered' : item.origin ?? 'unmatched';
  }
  for (const item of mold.decisions) {
    const sourceRef = exactConversationSource([item.decision, item.reason], turns, file);
    item.source_ref = sourceRef ?? item.source_ref ?? null;
    item.origin = sourceRef ? 'discovered' : item.origin ?? 'unmatched';
  }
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

async function readWorldPolicyPages(
  worldClient: WorldMcpClient,
  tools: Array<{ name: string; inputSchema?: unknown }>
): Promise<Array<{ title: string; content: unknown }>> {
  const pages: Array<{ title: string; content: unknown }> = [];
  const hasList = tools.some((t) => t.name === 'policy_list');
  const readTool = tools.find((t) => t.name === 'policy_read');
  if (!hasList || !readTool) return pages;

  try {
    let listedRaw: unknown = await worldClient.callTool<unknown>('policy_list', {});
    if (typeof listedRaw === 'string') {
      try { listedRaw = JSON.parse(listedRaw); } catch {}
    }
    let listedData: unknown = listedRaw;
    for (let i = 0; i < 5; i++) {
      if (typeof listedData === 'string') {
        try { listedData = JSON.parse(listedData); } catch { break; }
      }
      if (listedData && typeof listedData === 'object' && !Array.isArray(listedData)) {
        const rec = listedData as Record<string, unknown>;
        if ('data' in rec && rec.data != null) { listedData = rec.data; continue; }
        if ('result' in rec && rec.result != null) { listedData = rec.result; continue; }
        if ('response' in rec && rec.response != null) { listedData = rec.response; continue; }
      }
      break;
    }
    const listedRec = (listedData && typeof listedData === 'object' && !Array.isArray(listedData))
      ? (listedData as Record<string, unknown>)
      : {};
    const arr = Array.isArray(listedData)
      ? listedData
      : Array.isArray(listedRec.pages)
        ? (listedRec.pages as unknown[])
        : Array.isArray(listedRec.policies)
          ? (listedRec.policies as unknown[])
          : Array.isArray(listedRec.items)
            ? (listedRec.items as unknown[])
            : Array.isArray(listedRec.docs)
              ? (listedRec.docs as unknown[])
              : Array.isArray(listedRec.files)
                ? (listedRec.files as unknown[])
                : Object.keys(listedRec).filter((k) => !['ok', 'error', 'grade', 'status', 'replayed', 'tool', 'response'].includes(k));

    if (arr.length === 0) {
      console.warn('[discovery] policy_list returned empty list:', JSON.stringify(listedRaw).slice(0, 300));
    }

    const schemaProps = Object.keys(
      ((readTool.inputSchema as Record<string, unknown>)?.properties as Record<string, unknown>) || {}
    );
    const keyName =
      schemaProps.find((p) => ['page_id', 'slug', 'policy_id', 'id', 'name', 'title'].includes(p)) ||
      schemaProps[0] ||
      'page_id';

    for (const item of arr.slice(0, 20)) {
      const rec = typeof item === 'string' ? { [keyName]: item, id: item, slug: item } : (item as Record<string, unknown>);
      const keyVal = String(rec[keyName] ?? rec.page_id ?? rec.id ?? rec.slug ?? rec.name ?? rec.title ?? '');
      if (!keyVal) continue;
      let contentRaw = await worldClient.callTool<unknown>('policy_read', { [keyName]: keyVal }).catch((e) => {
        if (isWorldAuthenticationError(e)) throw e;
        console.warn('[discovery] policy_read failed:', e instanceof Error ? e.message : e);
        return null;
      });
      if (typeof contentRaw === 'string') {
        try { contentRaw = JSON.parse(contentRaw); } catch {}
      }
      if (contentRaw !== null) {
        let content: unknown = contentRaw;
        for (let i = 0; i < 4; i++) {
          if (typeof content === 'string') { try { content = JSON.parse(content); } catch { break; } }
          if (content && typeof content === 'object' && !Array.isArray(content)) {
            const cRec = content as Record<string, unknown>;
            if ('data' in cRec && cRec.data != null) { content = cRec.data; continue; }
            if ('result' in cRec && cRec.result != null) { content = cRec.result; continue; }
            if ('response' in cRec && cRec.response != null) { content = cRec.response; continue; }
          }
          break;
        }
        pages.push({ title: keyVal, content });
      }
    }
  } catch (err) {
    if (isWorldAuthenticationError(err)) throw err;
    console.warn('[discovery] policy_list failed:', err instanceof Error ? err.message : err);
  }
  return pages;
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
  progress?: { turns: ConversationTurn[]; completedQuestionKeys: string[] };
  onProgress?: (progress: { turns: ConversationTurn[]; completedQuestionKeys: string[] }) => Promise<void>;
}): Promise<{ mold: ProductMold; modelUsed: string; tokensIn: number; tokensOut: number; costUsd: number }> {
  const tools = await params.worldClient.listTools();
  const brief = await params.worldClient.worldBrief();
  const people = extractPeople(brief);
  const fetchedPolicyPages = await readWorldPolicyPages(params.worldClient, tools);
  const policyPages =
    fetchedPolicyPages.length > 0 ? fetchedPolicyPages : (params.previousMold?.policy_pages ?? []);

  const turns: ConversationTurn[] = [...(params.progress?.turns ?? [])];
  const completedQuestionKeys = new Set(params.progress?.completedQuestionKeys ?? []);
  let modelUsed = 'deterministic-discovery-fallback';
  let tokensIn = 0;
  let tokensOut = 0;
  let costUsd = 0;

  let plannedQuestions = buildFallbackQuestions(people, params.kind);

  try {
    const planRes = await callRoutedModel({
      stage: 'discovery-plan',
      tier: 'fast',
      runId: params.runId,
      gateway: params.gateway,
      system:
        'You plan discovery questions for a software factory. Return strictly JSON: {"questions":[{"person_id":"...","question":"..."}]}. Each question <= 450 chars. Propose up to 32 targeted questions distributed across ALL listed people covering exact rules/cutoffs/timezones/tool formats, money units and approval limits/channels, safety/allergen/privacy/VIP/office evidence, every delivery kind/payload field, duplicate merge scope, reply formatting, transient errors/idempotency, and every field in tool descriptions/schemas such as final_sale, gift_card, delivered_at, refund windows, item/line/unit pricing, item_count, partial vs whole refunds, dual-approval precedence, strict > vs inclusive >= boundaries, and same-order/week/box merge scope. Ask people about uncovered flags/rules.',
      user: JSON.stringify({
        kind: params.kind,
        client_name: params.clientName,
        request_text: params.requestText,
        brief,
        people,
        policy_pages: policyPages,
        tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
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
        const seen = new Set(plannedQuestions.map((q) => q.person_id + ':' + q.question.toLowerCase()));
        for (const fq of filtered) {
          const k = fq.person_id + ':' + fq.question.toLowerCase();
          if (!seen.has(k)) {
            seen.add(k);
            plannedQuestions.push(fq);
          }
        }
      }
    }
  } catch (err) {
    console.warn('[discovery] Using deterministic question plan:', err instanceof Error ? err.message : err);
  }

  for (const q of plannedQuestions.slice(0, 48)) {
    const questionKey = `${q.person_id}:${q.question.trim().toLowerCase()}`;
    if (completedQuestionKeys.has(questionKey)) continue;
    try {
      const answer = await params.worldClient.worldAsk(q.person_id, q.question);
      turns.push({
        timestamp: new Date().toISOString(),
        order_id: params.orderId,
        person_id: q.person_id,
        question: q.question,
        answer,
      });
      completedQuestionKeys.add(questionKey);
      const progress = { turns: [...turns], completedQuestionKeys: [...completedQuestionKeys] };
      await params.artifacts.saveConversation(params.runId, params.orderId, params.productId, brief, turns);
      await params.onProgress?.(progress);
    } catch (err) {
      if (isWorldAuthenticationError(err)) throw err;
      console.warn(`[discovery] ask_person failed for ${q.person_id}:`, err instanceof Error ? err.message : err);
    }
  }

  await params.artifacts.saveConversation(params.runId, params.orderId, params.productId, brief, turns);

  const inferredMoney = inferMoneyInCents({
    tools,
    brief,
    policyPages,
    turns,
    requestText: params.requestText,
    previousMoneyInCents: params.previousMold?.money_in_cents,
  });
  let moneyInCents = inferredMoney.value;
  let moneyReason = inferredMoney.reason;
  let moneyExplicit = inferredMoney.explicit;

  let rules: MoldRule[] = params.previousMold?.rules ?? [];
  let defaults: MoldDefault[] = [
    ...(params.previousMold?.defaults ?? []),
    {
      field: 'timezone_and_date_clock',
      chosen_default: 'Use virtual_now from each delivery/order for all date calculations (day 0 = delivery date).',
      reason: 'Required by virtual time contract; never use host wall clock.',
      confirm_with_client: false,
      source_ref: null,
      origin: 'default_fallback',
    },
  ];
  let decisions: MoldDecision[] = [
    ...(params.previousMold?.decisions ?? []),
    {
      topic: 'logic_vs_llm_boundary',
      decision:
        'Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction.',
      reason: 'Ensures 100% repeatability on routine rules and predictable low cost per delivery.',
      source_ref: null,
      origin: 'default_fallback',
    },
  ];

  try {
    const synthRes = await callRoutedModel({
      stage: 'discovery-mold',
      tier: 'strong',
      runId: params.runId,
      gateway: params.gateway,
      system:
        'Synthesize a software product Mold from discovery Q&A and policy pages. Return strictly JSON: {"money_in_cents":true|false|null,"money_units_reason":"...","rules":[{"id":"R1","summary":"...","source":"person_id"}],"defaults":[{"field":"...","chosen_default":"...","reason":"...","confirm_with_client":true}],"decisions":[{"topic":"...","decision":"...","reason":"..."}]}. Do not invent conversation citations or quote text that does not appear verbatim in a saved turn; source_ref is attached by deterministic post-processing only. Set money_in_cents=true ONLY if tool schemas/descriptions or answers/policy pages EXPLICITLY state amounts are in cents/minor units; NEVER assume cents from "$" or "EUR" symbols alone. Every gap not explicitly answered MUST appear in defaults. On change orders, preserve all still-valid rules from previous_mold alongside updated/new rules.',
      user: JSON.stringify({
        kind: params.kind,
        request_text: params.requestText,
        brief,
        policy_pages: policyPages,
        turns,
        previous_mold: params.previousMold ?? null,
      }),
    });
    modelUsed = synthRes.model;
    tokensIn += synthRes.tokensIn;
    tokensOut += synthRes.tokensOut;
    costUsd += synthRes.costUsd;
    const parsed = safeParseJson<{
      money_in_cents?: boolean | null;
      money_units_reason?: string;
      rules?: MoldRule[];
      defaults?: MoldDefault[];
      decisions?: MoldDecision[];
    }>(synthRes.text);
    if (typeof parsed?.money_in_cents === 'boolean') {
      const evidenceText = JSON.stringify({
        tools,
        policyPages,
        answers: turns.map((t) => t.answer),
      }).toLowerCase();
      const hasCentsEvidence = /\bminor[\s_-]*units?\b|\b(cent|cents|pence)\b|_cents\b/.test(evidenceText);
      if (!parsed.money_in_cents || hasCentsEvidence) {
        moneyInCents = parsed.money_in_cents;
        moneyExplicit = true;
        moneyReason = parsed.money_units_reason?.trim() || moneyReason;
      }
    }
    if (parsed?.rules && parsed.rules.length > 0) {
      rules =
        params.kind === 'change' && params.previousMold?.rules?.length
          ? mergeByKey(params.previousMold.rules, parsed.rules, (r) => r.id.trim().toLowerCase())
          : parsed.rules;
    }
    if (parsed?.defaults && parsed.defaults.length > 0) {
      defaults =
        params.kind === 'change' && params.previousMold?.defaults?.length
          ? mergeByKey(params.previousMold.defaults, parsed.defaults, (d) => d.field.trim().toLowerCase())
          : parsed.defaults;
    }
    if (parsed?.decisions && parsed.decisions.length > 0) {
      decisions =
        params.kind === 'change' && params.previousMold?.decisions?.length
          ? mergeByKey(params.previousMold.decisions, parsed.decisions, (d) => d.topic.trim().toLowerCase())
          : parsed.decisions;
    }
  } catch (err) {
    console.warn('[discovery] Using deterministic mold synthesis:', err instanceof Error ? err.message : err);
    if (turns.length > 0) {
      const fallbackRules = turns.map((t, idx) => ({
        id: `${params.kind === 'change' ? 'CHG-' : ''}Q${idx + 1}`,
        summary: `${t.person_id}: ${JSON.stringify(t.answer)}`,
        source: t.person_id,
        source_ref: null,
        origin: 'unmatched' as const,
      }));
      rules = mergeByKey(rules, fallbackRules, (r) => r.id.trim().toLowerCase());
    }
  }

  decisions = mergeByKey(
    decisions,
    [
      {
        topic: 'money_units',
        decision: `money_in_cents=${moneyInCents}`,
        reason: moneyReason,
        source_ref: null,
        origin: 'unmatched',
      },
    ],
    (d) => d.topic.trim().toLowerCase()
  );
  if (!moneyExplicit) {
    defaults = mergeByKey(
      defaults,
      [
        {
          field: 'money_in_cents',
          chosen_default: String(moneyInCents),
          reason: moneyReason,
          confirm_with_client: true,
          source_ref: null,
          origin: 'default_fallback',
        },
      ],
      (d) => d.field.trim().toLowerCase()
    );
  }

  const mold: ProductMold = {
    product_id: params.productId,
    client_name: params.clientName,
    version: params.version,
    virtual_now: params.virtualNow,
    request_text: params.requestText,
    money_in_cents: moneyInCents,
    policy_pages: policyPages,
    people,
    discovered_tools: tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
    rules,
    defaults,
    decisions,
    raw_answers: [...(params.previousMold?.raw_answers ?? []), ...turns],
  };
  addMoldProvenance(
    mold,
    turns,
    `conversations/${params.runId}-${params.orderId}.json`
  );

  await fs.mkdir(params.repoDir, { recursive: true });
  await fs.writeFile(path.join(params.repoDir, 'mold.json'), JSON.stringify(mold, null, 2), 'utf8');

  const mdLines = [
    `# Product Mold: ${params.clientName} (${params.productId})`,
    `- Version: ${params.version}`,
    `- Virtual Now: ${params.virtualNow}`,
    `- Money Units: ${moneyInCents ? 'minor units (cents)' : 'whole currency units'}`,
    '',
    '## Original Request',
    params.requestText,
    '',
    '## Rules',
    ...mold.rules.map((r) => `- **${r.id}** (${r.source}): ${r.summary}`),
    '',
    '## Defaults (Unanswered Gaps Marked Explicitly)',
    ...mold.defaults.map(
      (d) =>
        `- **[DEFAULT] ${d.field}**: ${d.chosen_default} — _Reason_: ${d.reason} (Confirm: ${d.confirm_with_client})`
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

