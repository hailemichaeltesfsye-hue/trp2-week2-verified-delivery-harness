import fs from 'node:fs/promises';
import path from 'node:path';

interface ConversationTurn {
  person_id?: string;
  question?: string;
  answer?: unknown;
}

interface ConversationRecord {
  product_id?: string;
  turns?: ConversationTurn[];
}

interface MoldField {
  source_ref?: {
    file?: string;
    turn_index?: number;
    speaker_or_tool?: string;
    excerpt?: string;
  } | null;
  origin?: 'discovered' | 'default_fallback' | 'unmatched';
  [key: string]: unknown;
}

interface MoldRecord {
  product_id?: string;
  rules?: MoldField[];
  defaults?: MoldField[];
  decisions?: MoldField[];
}

interface ProvenanceCounts {
  linked: number;
  unmatched: number;
  default_fallback: number;
}

function textValues(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(textValues);
  if (value && typeof value === 'object') {
    return Object.values(value as Record<string, unknown>).flatMap(textValues);
  }
  return [];
}

function candidatesFor(field: MoldField, collection: 'rules' | 'defaults' | 'decisions'): string[] {
  const keys =
    collection === 'rules'
      ? ['summary']
      : collection === 'defaults'
        ? ['chosen_default', 'reason']
        : ['decision', 'reason'];
  return keys
    .map((key) => field[key])
    .filter((value): value is string => typeof value === 'string' && value.trim().length >= 20);
}

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const conversationDir = path.join(repoRoot, 'conversations');
  const moldDir = path.join(repoRoot, 'molds');
  const conversations = new Map<string, Array<{ file: string; turns: ConversationTurn[] }>>();
  for (const name of (await fs.readdir(conversationDir)).filter((file) => file.endsWith('.json')).sort()) {
    const raw = JSON.parse(await fs.readFile(path.join(conversationDir, name), 'utf8')) as ConversationRecord;
    if (!raw.product_id || !Array.isArray(raw.turns)) continue;
    const records = conversations.get(raw.product_id) ?? [];
    records.push({ file: `conversations/${name}`, turns: raw.turns });
    conversations.set(raw.product_id, records);
  }

  const counts: Record<'rules' | 'defaults' | 'decisions', ProvenanceCounts> = {
    rules: { linked: 0, unmatched: 0, default_fallback: 0 },
    defaults: { linked: 0, unmatched: 0, default_fallback: 0 },
    decisions: { linked: 0, unmatched: 0, default_fallback: 0 },
  };
  const moldFiles: string[] = [];
  for (const productId of (await fs.readdir(moldDir)).sort()) {
    const file = path.join(moldDir, productId, 'mold.json');
    let raw: string;
    try {
      raw = await fs.readFile(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw err;
    }
    const mold = JSON.parse(raw) as MoldRecord;
    const productConversations = conversations.get(mold.product_id ?? productId) ?? [];
    let changed = false;
    for (const collection of ['rules', 'defaults', 'decisions'] as const) {
      for (const field of mold[collection] ?? []) {
        const candidates = candidatesFor(field, collection);
        let sourceRef: MoldField['source_ref'] = null;
        search: for (const conversation of productConversations) {
          for (let turnIndex = 0; turnIndex < conversation.turns.length; turnIndex += 1) {
            const turn = conversation.turns[turnIndex];
            if (!turn.person_id) continue;
            const texts = [turn.question ?? '', ...textValues(turn.answer)];
            const excerpt = candidates.find((candidate) => texts.some((text) => text.includes(candidate)));
            if (!excerpt) continue;
            sourceRef = {
              file: conversation.file,
              turn_index: turnIndex,
              speaker_or_tool: turn.person_id,
              excerpt,
            };
            break search;
          }
        }

        const origin = sourceRef ? 'discovered' : field.origin === 'default_fallback' ? 'default_fallback' : 'unmatched';
        if (
          JSON.stringify(field.source_ref ?? null) !== JSON.stringify(sourceRef) ||
          field.origin !== origin
        ) {
          changed = true;
        }
        field.source_ref = sourceRef;
        field.origin = origin;
        counts[collection][sourceRef ? 'linked' : origin] += 1;
      }
    }
    if (changed) {
      await fs.writeFile(file, `${JSON.stringify(mold, null, 2)}\n`, 'utf8');
    }
    moldFiles.push(`molds/${productId}/mold.json`);
  }

  const totals: ProvenanceCounts = { linked: 0, unmatched: 0, default_fallback: 0 };
  for (const group of Object.values(counts)) {
    totals.linked += group.linked;
    totals.unmatched += group.unmatched;
    totals.default_fallback += group.default_fallback;
  }
  const summary = {
    method: 'Exact substring match of a full mold field value (minimum 20 characters) against a saved conversation question or answer.',
    source_ref_turn_index: 'zero-based index in the referenced conversation turns array',
    mold_files: moldFiles,
    counts_by_collection: counts,
    totals,
  };
  const output = path.join(repoRoot, 'evidence', 'mold-provenance-summary.json');
  await fs.mkdir(path.dirname(output), { recursive: true });
  await fs.writeFile(output, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({ output: 'evidence/mold-provenance-summary.json', totals, counts_by_collection: counts }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
