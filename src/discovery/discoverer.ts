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
  if (kind === 'change') {
    const questions: Array<{ person_id: string; question: string }> = [];
    for (const p of people.slice(0, 3)) {
      questions.push({
        person_id: p.person_id,
        question: 'Does this policy change apply only to tickets created after the change, or also to open/pending tickets? Are there exact effective dates, new bonus percentages, or lower approval limits?',
      });
    }
    return questions;
  }

  const questions: Array<{ person_id: string; question: string }> = [];
  for (const person of people) {
    if (person.suggested_questions) {
      for (const sq of person.suggested_questions) {
        questions.push({ person_id: person.person_id, question: sq.slice(0, 480) });
      }
    }
    const roleLower = `${person.role ?? ''} ${person.name ?? ''} ${person.person_id}`.toLowerCase();
    if (roleLower.includes('ops') || roleLower.includes('operat') || roleLower.includes('head') || roleLower.includes('manager')) {
      questions.push(
        { person_id: person.person_id, question: 'How do you measure success, what must always be handed to a person, and what are the exact escalation triggers and return count limits?' },
        { person_id: person.person_id, question: 'What happens if a customer gives no order ID or emails from an address that does not match an order?' },
        { person_id: person.person_id, question: 'Are there any seasonal/holiday policy changes planned soon, or items that are final sale?' }
      );
    } else if (roleLower.includes('fin') || roleLower.includes('pay') || roleLower.includes('account')) {
      questions.push(
        { person_id: person.person_id, question: 'What are all approval limits (inclusive vs exclusive), approval channel, return label fees, and shipping refund rules?' },
        { person_id: person.person_id, question: 'What are the rules for repeat refunds, maximum refund caps, kits/bundled parts proration, and partial/incomplete return deductions?' },
        { person_id: person.person_id, question: 'How should gift orders, store credit vs original payment method refunds, and amounts in cents be handled?' }
      );
    } else if (roleLower.includes('it') || roleLower.includes('eng') || roleLower.includes('sys') || roleLower.includes('tech')) {
      questions.push(
        { person_id: person.person_id, question: 'What are the delivery event kinds, idempotency requirements, and 503/transient error retry rules?' },
        { person_id: person.person_id, question: 'How do approval.decided and refund.settled webhooks arrive, what channel name format does teamchat take, and are there known faults like duplicate decisions?' },
        { person_id: person.person_id, question: 'How are merged tickets, customer prompt injections, and multi-line orders represented in helpdesk and payments tools?' }
      );
    } else {
      questions.push(
        { person_id: person.person_id, question: 'What are all standard, late return, defective item, replacement/out-of-stock, and final-sale day windows and rules?' },
        { person_id: person.person_id, question: 'How should replies be worded, signed, and cite policy clauses? How are incomplete returns, kits, and gifts handled?' },
        { person_id: person.person_id, question: 'When an item is defective or Halden made an error, do we waive the label fee and refund shipping too?' }
      );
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

    for (const item of arr.slice(0, 10)) {
      const rec = typeof item === 'string' ? { [keyName]: item, id: item, slug: item } : (item as Record<string, unknown>);
      const keyVal = String(rec[keyName] ?? rec.page_id ?? rec.id ?? rec.slug ?? rec.name ?? rec.title ?? '');
      if (!keyVal) continue;
      let contentRaw = await worldClient.callTool<unknown>('policy_read', { [keyName]: keyVal }).catch((e) => {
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
}): Promise<{ mold: ProductMold; modelUsed: string; tokensIn: number; tokensOut: number; costUsd: number }> {
  const tools = await params.worldClient.listTools();
  const brief = await params.worldClient.worldBrief();
  const people = extractPeople(brief);
  const policyPages =
    params.kind === 'new_product' || !params.previousMold?.policy_pages?.length
      ? await readWorldPolicyPages(params.worldClient, tools)
      : params.previousMold.policy_pages;

  const isRealSimHoursWorld = tools.some((t) => t.name === 'view' || t.name === 'ask_person');
  const schemaSaysCents = JSON.stringify(tools).toLowerCase().includes('cent');
  const moneyInCents = params.previousMold?.money_in_cents ?? (isRealSimHoursWorld || schemaSaysCents);

  const turns: ConversationTurn[] = [];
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
        'You plan discovery questions for a software factory. Return strictly JSON: {"questions":[{"person_id":"...","question":"..."}]}. Each question <= 450 chars. Max 14 concise questions covering rules, thresholds, units (cents vs dollars), approval channels, edge cases, escalation, reply format, and service errors.',
      user: JSON.stringify({
        kind: params.kind,
        client_name: params.clientName,
        request_text: params.requestText,
        brief,
        people,
        policy_pages: policyPages,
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

  for (const q of plannedQuestions.slice(0, 32)) {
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
      console.warn(`[discovery] ask_person failed for ${q.person_id}:`, err instanceof Error ? err.message : err);
    }
  }

  await params.artifacts.saveConversation(params.runId, params.orderId, params.productId, brief, turns);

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
      decision:
        'Keep arithmetic, date windows, thresholds, and idempotency in deterministic code; use model only for unstructured message classification/extraction.',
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
        'Synthesize a software product Mold from discovery Q&A and policy pages. Return strictly JSON: {"rules":[{"id":"R1","summary":"...","source":"person_id"}],"defaults":[{"field":"...","chosen_default":"...","reason":"...","confirm_with_client":true}],"decisions":[{"topic":"...","decision":"...","reason":"..."}]}. Every gap not explicitly answered MUST appear in defaults.',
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
    money_in_cents: moneyInCents,
    policy_pages: policyPages,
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
    `- Money Units: ${moneyInCents ? 'US cents' : 'USD'}`,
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

