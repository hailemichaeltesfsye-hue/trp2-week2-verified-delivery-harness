import fs from 'node:fs/promises';
import path from 'node:path';

interface LedgerRow {
  timestamp: string;
  run_id: string;
  order_id: string;
  product_id: string;
  stage: string;
  model: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  estimated_cost: boolean;
  duration_ms: number;
  outcome: string;
}

interface RoutingRow extends Record<string, unknown> {
  run_id?: string;
  stage?: string;
  fromModel?: string;
  toModel?: string;
  from_model?: string;
  to_model?: string;
}

interface GroupSummary {
  key: string;
  ledger_row_count: number;
  unique_run_count: number;
  tokens_in: number;
  tokens_out: number;
  recorded_cost_usd: number;
  duration_ms_total: number;
  estimated_rows: number;
  routing_switches: number;
  runs: Set<string>;
}

const HISTORICAL_MISSING = 'not_recorded_in_historical_run';

function sumRounded(values: number[]): number {
  return Number(values.reduce((sum, value) => sum + value, 0).toFixed(7));
}

function redactReason(value: unknown): string {
  return String(value ?? '')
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

async function readJsonl<T>(filePath: string): Promise<T[]> {
  const raw = await fs.readFile(filePath, 'utf8');
  const rows: T[] = [];
  for (const [index, line] of raw.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line) as T);
    } catch {
      throw new Error(`Malformed JSONL at ${filePath}:${index + 1}`);
    }
  }
  return rows;
}

function createGroup(key: string): GroupSummary {
  return {
    key,
    ledger_row_count: 0,
    unique_run_count: 0,
    tokens_in: 0,
    tokens_out: 0,
    recorded_cost_usd: 0,
    duration_ms_total: 0,
    estimated_rows: 0,
    routing_switches: 0,
    runs: new Set<string>(),
  };
}

function addRow(group: GroupSummary, row: LedgerRow): void {
  group.ledger_row_count += 1;
  group.runs.add(row.run_id);
  group.tokens_in += Number(row.tokens_in || 0);
  group.tokens_out += Number(row.tokens_out || 0);
  group.recorded_cost_usd += Number(row.cost_usd || 0);
  group.duration_ms_total += Number(row.duration_ms || 0);
  if (row.estimated_cost) group.estimated_rows += 1;
}

function serializeGroups(groups: Map<string, GroupSummary>): Array<Record<string, unknown>> {
  return [...groups.values()]
    .sort((a, b) => a.key.localeCompare(b.key))
    .map(({ runs, ...summary }) => ({
      ...summary,
      unique_run_count: runs.size,
      recorded_cost_usd: Number(summary.recorded_cost_usd.toFixed(7)),
    }));
}

function groupBy(
  rows: LedgerRow[],
  getKey: (row: LedgerRow) => string
): Map<string, GroupSummary> {
  const groups = new Map<string, GroupSummary>();
  for (const row of rows) {
    const key = getKey(row);
    const group = groups.get(key) ?? createGroup(key);
    addRow(group, row);
    groups.set(key, group);
  }
  return groups;
}

function normalizeSwitch(row: RoutingRow): Record<string, unknown> {
  const has = (key: string) => Object.prototype.hasOwnProperty.call(row, key);
  return {
    timestamp: row.timestamp ?? null,
    run_id: row.run_id ?? null,
    stage: row.stage ?? null,
    fromModel: row.fromModel ?? row.from_model ?? HISTORICAL_MISSING,
    toModel: row.toModel ?? row.to_model ?? HISTORICAL_MISSING,
    reason: redactReason(row.reason),
    beforeCostUsd: has('beforeCostUsd') ? row.beforeCostUsd : HISTORICAL_MISSING,
    afterCostUsd: has('afterCostUsd') ? row.afterCostUsd : HISTORICAL_MISSING,
    beforeDurationMs: has('beforeDurationMs') ? row.beforeDurationMs : HISTORICAL_MISSING,
    afterDurationMs: has('afterDurationMs') ? row.afterDurationMs : HISTORICAL_MISSING,
  };
}

function markdownCell(value: unknown): string {
  return String(value ?? 'not recorded').replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ');
}

function renderTable(
  title: string,
  groups: Array<Record<string, unknown>>,
  label: string
): string[] {
  const lines = [
    `## ${title}`,
    '',
    `| ${label} | Ledger rows | Unique runs | Input tokens | Output tokens | Recorded cost USD | Duration ms total | Estimated rows | Routing switches |`,
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|',
  ];
  for (const group of groups) {
    lines.push(
      `| ${markdownCell(group.key)} | ${group.ledger_row_count} | ${group.unique_run_count} | ${group.tokens_in} | ${group.tokens_out} | ${Number(group.recorded_cost_usd).toFixed(7)} | ${group.duration_ms_total} | ${group.estimated_rows} | ${group.routing_switches} |`
    );
  }
  return lines;
}

async function main(): Promise<void> {
  const repoRoot = process.cwd();
  const ledgerDir = path.join(repoRoot, 'ledger');
  const ledgerRows: LedgerRow[] = [];
  for (const name of (await fs.readdir(ledgerDir)).filter((file) => file.endsWith('.jsonl') && file !== 'routing-switches.jsonl').sort()) {
    ledgerRows.push(...(await readJsonl<LedgerRow>(path.join(ledgerDir, name))));
  }
  const routingRows = await readJsonl<RoutingRow>(path.join(ledgerDir, 'routing-switches.jsonl'));
  const switches = routingRows.map(normalizeSwitch);

  const stageGroups = groupBy(ledgerRows, (row) => row.stage);
  const orderGroups = groupBy(
    ledgerRows,
    (row) => `${/change/i.test(row.order_id) ? 'change' : 'order'}:${row.order_id}`
  );
  const modelGroups = groupBy(ledgerRows, (row) => row.model);
  const routingAttribution = { matched_to_order: 0, ambiguous: 0, unmatched: 0 };
  const switchLedgerStage = (stage: string): string => {
    if (/^discovery-/i.test(stage)) return 'analyse';
    if (/^(?:change-policy-parse|implement)/i.test(stage)) return 'implement';
    return stage;
  };
  const findOrderRows = (route: Record<string, unknown>): LedgerRow[] => {
    const stage = switchLedgerStage(String(route.stage ?? ''));
    const timestamp = Date.parse(String(route.timestamp ?? ''));
    if (!Number.isFinite(timestamp)) return [];
    return ledgerRows.filter((row) => {
      if (row.run_id !== route.run_id || row.stage !== stage) return false;
      const completedAt = Date.parse(row.timestamp);
      if (!Number.isFinite(completedAt)) return false;
      const startedAt = completedAt - Number(row.duration_ms || 0);
      return timestamp >= startedAt && timestamp <= completedAt;
    });
  };

  for (const route of switches) {
    const stage = String(route.stage ?? '');
    const runId = String(route.run_id ?? '');
    const matchingRows = findOrderRows(route);
    const uniqueOrders = [...new Set(matchingRows.map((row) => row.order_id))];
    const orderKey =
      uniqueOrders.length === 1
        ? `${/change/i.test(uniqueOrders[0]) ? 'change' : 'order'}:${uniqueOrders[0]}`
        : null;
    const stageGroup = stageGroups.get(stage) ?? createGroup(stage);
    stageGroup.routing_switches += 1;
    stageGroups.set(stage, stageGroup);
    if (orderKey && orderGroups.has(orderKey)) {
      orderGroups.get(orderKey)!.routing_switches += 1;
      routingAttribution.matched_to_order += 1;
    } else {
      const key = uniqueOrders.length > 1 ? 'unattributed:ambiguous' : 'unattributed:no_matching_ledger_interval';
      const group = orderGroups.get(key) ?? createGroup(key);
      group.routing_switches += 1;
      orderGroups.set(key, group);
      if (uniqueOrders.length > 1) routingAttribution.ambiguous += 1;
      else routingAttribution.unmatched += 1;
    }

    const destinationModel = String(route.toModel);
    if (modelGroups.has(destinationModel)) modelGroups.get(destinationModel)!.routing_switches += 1;
    else {
      const group = modelGroups.get(destinationModel) ?? createGroup(destinationModel);
      group.routing_switches += 1;
      modelGroups.set(destinationModel, group);
    }
    if (!runId || matchingRows.length === 0) {
      route.order_attribution = 'unmatched_historical_route';
    } else if (uniqueOrders.length > 1) {
      route.order_attribution = 'ambiguous_run_and_stage';
    } else {
      route.order_id = uniqueOrders[0];
    }
  }

  const serializedStages = serializeGroups(stageGroups);
  const serializedOrders = serializeGroups(orderGroups);
  const serializedModels = serializeGroups(modelGroups);
  const total = {
    ledger_rows: ledgerRows.length,
    unique_runs: new Set(ledgerRows.map((row) => row.run_id)).size,
    tokens_in: ledgerRows.reduce((sum, row) => sum + Number(row.tokens_in || 0), 0),
    tokens_out: ledgerRows.reduce((sum, row) => sum + Number(row.tokens_out || 0), 0),
    recorded_cost_usd: sumRounded(ledgerRows.map((row) => Number(row.cost_usd || 0))),
    duration_ms_total: ledgerRows.reduce((sum, row) => sum + Number(row.duration_ms || 0), 0),
    estimated_rows: ledgerRows.filter((row) => row.estimated_cost).length,
    routing_switches: switches.length,
  };
  const historicalMissingFields = ['beforeCostUsd', 'afterCostUsd', 'beforeDurationMs', 'afterDurationMs'];
  const reconciliation = {
    source: 'committed ledger/*.jsonl; routing-switches.jsonl excluded from stage rows and summarized separately',
    count_semantics: 'ledger_rows count recorded stage rows; unique_runs count distinct run_id values; neither is an individual provider API-call count',
    totals: { ...total, recorded_cost_usd: Number(total.recorded_cost_usd.toFixed(7)) },
    routing_switch_attribution: routingAttribution,
    historical_routing_fields: Object.fromEntries(
      historicalMissingFields.map((field) => [
        field,
        switches.filter((route) => route[field] === HISTORICAL_MISSING).length,
      ])
    ),
    by_stage: serializedStages,
    by_order_and_change: serializedOrders,
    by_model: serializedModels,
    routing_switches: switches,
  };

  const evidenceDir = path.join(repoRoot, 'evidence');
  await fs.mkdir(evidenceDir, { recursive: true });
  await fs.writeFile(
    path.join(evidenceDir, 'ledger-reconciliation.json'),
    `${JSON.stringify(reconciliation, null, 2)}\n`,
    'utf8'
  );
  const markdown = [
    '# Ledger Reconciliation',
    '',
    'Source: committed `ledger/*.jsonl`. The routing-switch log is counted separately and excluded from stage-row totals.',
    '',
    'Ledger rows are recorded pipeline stage entries, not individual provider API calls. Cost is the recorded ledger estimate/reported value; it is not a gateway invoice.',
    '',
    `- Ledger rows: ${total.ledger_rows}`,
    `- Unique runs: ${total.unique_runs}`,
    `- Input tokens: ${total.tokens_in}`,
    `- Output tokens: ${total.tokens_out}`,
    `- Recorded cost USD: ${Number(total.recorded_cost_usd).toFixed(7)}`,
    `- Estimated-cost rows: ${total.estimated_rows}`,
    `- Routing-switch records: ${total.routing_switches}`,
    `- Routing switches matched to an order by observed event time within a ledger stage interval: ${routingAttribution.matched_to_order}`,
    `- Ambiguous/unmatched routing switches: ${routingAttribution.ambiguous + routingAttribution.unmatched}`,
    '',
    ...renderTable('By Stage', serializedStages, 'Stage'),
    '',
    ...renderTable('By Order and Change', serializedOrders, 'Order kind / ID'),
    '',
    ...renderTable('By Model', serializedModels, 'Model'),
    '',
    '## Routing Switch Comparison Fields',
    '',
    `Historical switch rows missing each before/after field: ${historicalMissingFields.map((field) => `${field}=${reconciliation.historical_routing_fields[field as keyof typeof reconciliation.historical_routing_fields]}`).join(', ')}. These are labeled \`${HISTORICAL_MISSING}\` in JSON; they are not reconstructed from prose effects.`,
    '',
    '| Run | Stage | From model | To model | Before cost USD | After cost USD | Before duration ms | After duration ms |',
    '|---|---|---|---|---|---|---|---|',
    ...switches.map(
      (route) =>
        `| ${markdownCell(route.run_id)} | ${markdownCell(route.stage)} | ${markdownCell(route.fromModel)} | ${markdownCell(route.toModel)} | ${markdownCell(route.beforeCostUsd)} | ${markdownCell(route.afterCostUsd)} | ${markdownCell(route.beforeDurationMs)} | ${markdownCell(route.afterDurationMs)} |`
    ),
    '',
  ].join('\n');
  await fs.writeFile(path.join(evidenceDir, 'ledger-reconciliation.md'), markdown, 'utf8');
  console.log(JSON.stringify({
    output: 'evidence/ledger-reconciliation.json',
    totals: reconciliation.totals,
    routing_switch_attribution: reconciliation.routing_switch_attribution,
  }));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
