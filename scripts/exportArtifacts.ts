import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

interface LedgerRow {
  timestamp: string;
  run_id: string;
  order_id: string;
  product_id: string;
  stage: string;
  harness: string;
  model: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  estimated_cost: boolean;
  duration_ms: number;
  outcome: string;
  commit_sha: string;
  issue_id?: string;
}

interface DeliveryRow {
  run_id: string;
  product_id: string;
  served_by_version: string;
  status: string;
  latency_ms: number;
  summary: string;
}

interface ReleaseRow {
  product_id: string;
  version: string;
  commit_sha: string;
  timestamp: string;
  run_id: string;
  order_id: string;
  kind: string;
}

interface ExaminerReportRow {
  product_id: string;
  version: string;
  passed: boolean;
  total?: number;
  total_checks: number;
  passed_checks: number;
  money_check_repeats: number;
  planted_bugs?: Array<{ bug_name: string; caught: boolean; caught_by?: string }>;
  mutation_testing?: { total_mutants: number; killed: number };
}

interface ProductIssueIndexRow {
  issue_id: string;
  run_id?: string;
  order_id?: string;
  kind?: string;
  created_at?: string;
  status?: string;
  path: string;
}

interface ProductIndexRow {
  product_id: string;
  repository: string | null;
  issues: ProductIssueIndexRow[];
}

type JsonRecord = Record<string, unknown>;

const SECRET_FIELD =
  /(?:^|_)(?:api_key|(?:(?:access|refresh|relay|app|factory|webhook|signing|github|simhours|client|bearer)_?)?token|secret|password|authorization|credential|private_key)(?:_|$)/i;
const SCHEMA_TEXT_FIELDS = new Set(['type', 'description', 'title', 'name', 'format']);

function normalizeKey(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[-\s]/g, '_').toLowerCase();
}

function redactSecrets(text: string): string {
  return text
    .replace(/swanrun\.v1\.[A-Za-z0-9._-]+/g, '[REDACTED_TOKEN]')
    .replace(/whsec_[A-Za-z0-9+/=]+/g, '[REDACTED_SECRET]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_SECRET]')
    .replace(/sk-(?:ant-|proj-|or-v1-)?[A-Za-z0-9_-]{16,}/g, '[REDACTED_SECRET]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}\b/g, '[REDACTED_SECRET]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_SECRET]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED_SECRET]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_SECRET]')
    .replace(/\bglpat-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_SECRET]')
    .replace(/x-access-token:[^\s@"\\]+/gi, 'x-access-token:[REDACTED]')
    .replace(
      /((?:api[_-]?key|(?:access|refresh|relay|app|factory|webhook|signing|github|simhours)?[_-]?token|client[_-]?secret|password|authorization)\s*[:=]\s*["']?)[^\s"'`,}]{12,}/gi,
      '$1[REDACTED_SECRET]'
    )
    .replace(
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
      '[REDACTED_PRIVATE_KEY]'
    )
    .replace(/(?:[A-Za-z]:[\\/](?:Users|Documents|home)[\\/]|\/(?:home|Users)\/)[^\s"'<>]+/g, '[LOCAL_PATH]');
}

function sanitizeValue(value: unknown, key = '', inheritedSensitive = false): unknown {
  const sensitive = inheritedSensitive || SECRET_FIELD.test(normalizeKey(key));
  if (typeof value === 'string') {
    if (sensitive && !SCHEMA_TEXT_FIELDS.has(key.toLowerCase())) return '[REDACTED_SECRET]';
    return redactSecrets(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, key, sensitive));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as JsonRecord).map(([childKey, childValue]) => [
        childKey,
        sanitizeValue(childValue, childKey, sensitive),
      ])
    );
  }
  return value;
}

function parseJsonl<T>(raw: string, label: string): T[] {
  const rows: T[] = [];
  for (const [index, line] of raw.split(/\r?\n/).entries()) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed) as T);
    } catch {
      throw new Error(`Malformed JSONL at ${label}:${index + 1}`);
    }
  }
  return rows;
}

async function listFilesSafe(dir: string, ext: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(ext))
    .map((entry) => entry.name)
    .sort();
}

async function sanitizeFileContent(filePath: string): Promise<string> {
  const raw = await fs.readFile(filePath, 'utf8');
  if (filePath.endsWith('.json')) {
    return `${JSON.stringify(sanitizeValue(JSON.parse(raw)), null, 2)}\n`;
  }
  if (filePath.endsWith('.jsonl')) {
    return `${parseJsonl<JsonRecord>(raw, filePath)
      .map((row) => JSON.stringify(sanitizeValue(row)))
      .join('\n')}${raw.trim() ? '\n' : ''}`;
  }
  return redactSecrets(raw);
}

async function exportFile(src: string, dest: string, dryRun: boolean): Promise<void> {
  const clean = await sanitizeFileContent(src);
  if (dryRun) return;
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, clean, 'utf8');
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

async function copyAndRedactDir(
  srcDir: string,
  destDir: string,
  ext: string,
  dryRun: boolean
): Promise<string[]> {
  const files = await listFilesSafe(srcDir, ext);
  for (const name of files) {
    await exportFile(path.join(srcDir, name), path.join(destDir, name), dryRun);
  }
  return files;
}

function getGitHubRepoSlug(config: string): string | null {
  const remoteUrl = config.match(/^\s*url\s*=\s*(.+?)\s*$/m)?.[1];
  if (!remoteUrl) return null;
  const match = remoteUrl.match(/github\.com[:/]([^/\s:]+)\/([^/?\s]+?)(?:\.git)?$/i);
  if (!match || !/^[A-Za-z0-9_.-]+$/.test(match[1]) || !/^[A-Za-z0-9_.-]+$/.test(match[2])) {
    return null;
  }
  return `${match[1]}/${match[2]}`;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

async function exportProductEvidence(
  workdir: string,
  repoRoot: string,
  dryRun: boolean
): Promise<{ products: ProductIndexRow[]; molds: { json: number; markdown: number } }> {
  const productsRoot = path.join(workdir, 'products');
  const productDirs = (await fs.readdir(productsRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const products: ProductIndexRow[] = [];
  const molds = { json: 0, markdown: 0 };

  for (const productId of productDirs) {
    const productDir = path.join(productsRoot, productId);
    const moldJson = path.join(productDir, 'mold.json');
    const moldMarkdown = path.join(productDir, 'MOLD.md');
    for (const [source, name, key] of [
      [moldJson, 'mold.json', 'json'],
      [moldMarkdown, 'MOLD.md', 'markdown'],
    ] as const) {
      if (!(await fileExists(source))) continue;
      await exportFile(source, path.join(repoRoot, 'molds', productId, name), dryRun);
      molds[key] += 1;
    }

    let repository: string | null = null;
    const gitConfig = path.join(productDir, '.git', 'config');
    if (await fileExists(gitConfig)) {
      repository = getGitHubRepoSlug(await fs.readFile(gitConfig, 'utf8'));
    }

    const issuesDir = path.join(productDir, '.harness', 'issues');
    const issueFiles = await fs
      .readdir(issuesDir, { withFileTypes: true })
      .then((entries) => entries.filter((entry) => entry.isFile() && entry.name.endsWith('.json')).map((entry) => entry.name).sort())
      .catch((err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') return [];
        throw err;
      });
    const issues: ProductIssueIndexRow[] = [];
    for (const name of issueFiles) {
      const source = path.join(issuesDir, name);
      const issue = JSON.parse(await fs.readFile(source, 'utf8')) as JsonRecord;
      const issueId = optionalString(issue.issue_id) ?? path.basename(name, '.json');
      const relativePath = `product-issues/${productId}/${name}`;
      await exportFile(source, path.join(repoRoot, relativePath), dryRun);
      issues.push({
        issue_id: issueId,
        run_id: optionalString(issue.run_id),
        order_id: optionalString(issue.order_id),
        kind: optionalString(issue.kind),
        created_at: optionalString(issue.created_at),
        status: optionalString(issue.status),
        path: relativePath,
      });
    }
    products.push({ product_id: productId, repository, issues });
  }

  if (!dryRun) {
    await fs.mkdir(path.join(repoRoot, 'product-issues'), { recursive: true });
    await fs.writeFile(
      path.join(repoRoot, 'product-issues', 'index.json'),
      `${JSON.stringify(
        {
          products,
          counts: {
            product_directories: products.length,
            github_repositories: products.filter((product) => product.repository !== null).length,
            local_issue_records: products.reduce((sum, product) => sum + product.issues.length, 0),
            products_with_local_issues: products.filter((product) => product.issues.length > 0).length,
          },
        },
        null,
        2
      )}\n`,
      'utf8'
    );
  }
  return { products, molds };
}

async function exportHoldoutSuites(workdir: string, repoRoot: string, dryRun: boolean): Promise<string[]> {
  const root = path.join(workdir, 'holdout-checks');
  const productDirs = (await fs.readdir(root, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  const exported: string[] = [];
  for (const productId of productDirs) {
    const dir = path.join(root, productId);
    const suites = (await fs.readdir(dir, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && /^suite-.*\.json$/.test(entry.name))
      .map((entry) => entry.name)
      .sort();
    for (const name of suites) {
      const relativePath = `holdout-checks/${productId}/${name}`;
      await exportFile(path.join(dir, name), path.join(repoRoot, relativePath), dryRun);
      exported.push(relativePath);
    }
  }
  return exported;
}

async function collectFilesRecursively(root: string, current = root): Promise<string[]> {
  const entries = await fs.readdir(current, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(current, entry.name);
    if (entry.isDirectory()) files.push(...(await collectFilesRecursively(root, fullPath)));
    else if (entry.isFile()) files.push(path.relative(root, fullPath).split(path.sep).join('/'));
  }
  return files.sort();
}

async function createEvidenceIndex(repoRoot: string): Promise<JsonRecord> {
  const evidenceDirs = [
    'ledger',
    'conversations',
    'deliveries',
    'examiner-reports',
    'releases',
    'holdout-checks',
    'molds',
    'product-issues',
    'evidence',
  ];
  const files: Array<{ path: string; records: number; sha256: string }> = [];
  const scorecardFieldNames = new Set([
    'score',
    'grade',
    'composite_grade',
    'availability',
    'outcome_correctness',
    'change',
    'consistency',
  ]);
  const scorecardFieldsWithValuesFound = new Set<string>();
  const scorecardNullPlaceholders: Record<string, number> = {};
  const scanScorecardFields = (value: unknown, sourcePath: string): void => {
    if (Array.isArray(value)) {
      for (const item of value) scanScorecardFields(item, sourcePath);
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value as JsonRecord)) {
      if (scorecardFieldNames.has(key.toLowerCase())) {
        if (child === null || child === '') {
          scorecardNullPlaceholders[key] = (scorecardNullPlaceholders[key] ?? 0) + 1;
        } else {
          scorecardFieldsWithValuesFound.add(`${sourcePath}:${key}`);
        }
      }
      scanScorecardFields(child, sourcePath);
    }
  };
  for (const dirName of evidenceDirs) {
    const dir = path.join(repoRoot, dirName);
    if (!(await fileExists(dir))) continue;
    for (const relativePath of await collectFilesRecursively(dir)) {
      const fullPath = path.join(dir, relativePath);
      const content = await fs.readFile(fullPath, 'utf8');
      let records = 0;
      if (relativePath.endsWith('.jsonl')) {
        const rows = parseJsonl<JsonRecord>(content, `${dirName}/${relativePath}`);
        records = rows.length;
        for (const row of rows) scanScorecardFields(row, `${dirName}/${relativePath}`);
      } else if (relativePath.endsWith('.json')) {
        const parsed = JSON.parse(content) as unknown;
        scanScorecardFields(parsed, `${dirName}/${relativePath}`);
        records = 1;
      }
      files.push({
        path: `${dirName}/${relativePath}`,
        records,
        sha256: createHash('sha256').update(content).digest('hex'),
      });
    }
  }

  const ledgerRows: LedgerRow[] = [];
  const deliveryRowsByRun = new Map<string, { file: string; rows: DeliveryRow[] }>();
  const deliveryFiles = await listFilesSafe(path.join(repoRoot, 'deliveries'), '.jsonl');
  for (const file of await listFilesSafe(path.join(repoRoot, 'ledger'), '.jsonl')) {
    if (file === 'routing-switches.jsonl') continue;
    const content = await fs.readFile(path.join(repoRoot, 'ledger', file), 'utf8');
    ledgerRows.push(...parseJsonl<LedgerRow>(content, `ledger/${file}`));
  }
  for (const file of deliveryFiles) {
    const content = await fs.readFile(path.join(repoRoot, 'deliveries', file), 'utf8');
    const rows = parseJsonl<DeliveryRow>(content, `deliveries/${file}`);
    if (rows.length === 0) continue;
    deliveryRowsByRun.set(rows[0].run_id, { file: `deliveries/${file}`, rows });
  }

  const releaseRows = parseJsonl<ReleaseRow>(
    await fs.readFile(path.join(repoRoot, 'releases', 'releases.jsonl'), 'utf8'),
    'releases/releases.jsonl'
  );
  const productIndex = JSON.parse(
    await fs.readFile(path.join(repoRoot, 'product-issues', 'index.json'), 'utf8')
  ) as {
    counts: {
      product_directories: number;
      github_repositories: number;
      local_issue_records: number;
    };
  };
  let releaseLedgerMatches = 0;
  let releaseIssueFilesFound = 0;
  for (const release of releaseRows) {
    const ledgerRow = ledgerRows.find(
      (row) =>
        row.commit_sha === release.commit_sha &&
        row.run_id === release.run_id &&
        row.order_id === release.order_id
    );
    if (!ledgerRow) continue;
    releaseLedgerMatches += 1;
    if (
      ledgerRow.issue_id &&
      (await fileExists(
        path.join(repoRoot, 'product-issues', release.product_id, `${ledgerRow.issue_id}.json`)
      ))
    ) {
      releaseIssueFilesFound += 1;
    }
  }

  const deliveryRuns: Record<string, JsonRecord> = {};
  for (const [runId, { file, rows }] of deliveryRowsByRun) {
    const statusCounts: Record<string, number> = {};
    const versionCounts: Record<string, number> = {};
    const httpStatusCounts: Record<string, number> = {};
    const summaryMarkers: Record<string, number> = {
      input_request_id: 0,
      ticket_not_found: 0,
      action_not_determined: 0,
      action_word: 0,
      no_action: 0,
      outside_window: 0,
      mcp_text: 0,
      request_timed_out: 0,
      fetch_failed: 0,
    };
    const latencies: number[] = [];
    for (const row of rows) {
      statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
      versionCounts[row.served_by_version] = (versionCounts[row.served_by_version] ?? 0) + 1;
      latencies.push(Number(row.latency_ms || 0));
      const summary = String(row.summary || '');
      for (const match of summary.matchAll(/\bHTTP\s*(\d{3})\b/gi)) {
        httpStatusCounts[match[1]] = (httpStatusCounts[match[1]] ?? 0) + 1;
      }
      const markers: Array<[keyof typeof summaryMarkers, RegExp]> = [
        ['input_request_id', /\binput_request_id\b/i],
        ['ticket_not_found', /ticket not found/i],
        ['action_not_determined', /(?:could not|cannot|unable to).{0,30}determin.{0,30}action|(?:undetermined|unknown).{0,20}action/i],
        ['action_word', /\baction\b/i],
        ['no_action', /\bno action\b|no actionable/i],
        ['outside_window', /outside.{0,40}window/i],
        ['mcp_text', /\bmcp\b/i],
        ['request_timed_out', /request timed out|timed out/i],
        ['fetch_failed', /fetch failed/i],
      ];
      for (const [marker, pattern] of markers) {
        if (pattern.test(summary)) summaryMarkers[marker] += 1;
      }
    }
    const maxLatency = Math.max(...latencies);
    deliveryRuns[runId] = {
      source_file: file,
      rows: rows.length,
      status_counts: statusCounts,
      version_counts: versionCounts,
      http_status_counts: httpStatusCounts,
      summary_marker_counts: summaryMarkers,
      latency_ms: {
        median: getMedian(latencies),
        mean: latencies.reduce((sum, latency) => sum + latency, 0) / latencies.length,
        max: maxLatency,
      },
    };
  }

  return {
    files,
    totals: {
      evidence_files: files.length,
      ledger_stage_rows: ledgerRows.length,
      tokens_in: ledgerRows.reduce((sum, row) => sum + Number(row.tokens_in || 0), 0),
      tokens_out: ledgerRows.reduce((sum, row) => sum + Number(row.tokens_out || 0), 0),
      cost_usd: Number(ledgerRows.reduce((sum, row) => sum + Number(row.cost_usd || 0), 0).toFixed(7)),
      estimated_cost_rows: ledgerRows.filter((row) => row.estimated_cost).length,
      delivery_files: deliveryFiles.length,
      delivery_rows: Object.values(deliveryRuns).reduce(
        (sum, run) => sum + Number(run.rows || 0),
        0
      ),
      release_rows: releaseRows.length,
      release_ledger_matches: releaseLedgerMatches,
      release_issue_files_found: releaseIssueFilesFound,
      product_directories: productIndex.counts.product_directories,
      github_repositories: productIndex.counts.github_repositories,
      local_issue_records: productIndex.counts.local_issue_records,
      mold_json_files: files.filter((file) => file.path.startsWith('molds/') && file.path.endsWith('/mold.json')).length,
      mold_markdown_files: files.filter((file) => file.path.startsWith('molds/') && file.path.endsWith('/MOLD.md')).length,
      holdout_suite_files: files.filter((file) => file.path.startsWith('holdout-checks/') && file.path.endsWith('.json')).length,
    },
    scorecard_fields_with_values_found: [...scorecardFieldsWithValuesFound].sort(),
    scorecard_null_placeholders: scorecardNullPlaceholders,
    delivery_runs: deliveryRuns,
  };
}

function markdownCell(value: unknown): string {
  return String(value ?? 'not recorded').replace(/\|/g, '\\|').replace(/[\r\n]/g, ' ');
}

function renderReleases(
  releases: ReleaseRow[],
  ledgerRows: LedgerRow[],
  routingRows: JsonRecord[],
  products: ProductIndexRow[]
): string {
  const productById = new Map(products.map((product) => [product.product_id, product]));
  const issuePaths = new Set(products.flatMap((product) => product.issues.map((issue) => issue.path)));
  const lines = [
    '# Release Traceability',
    '',
    'Source: committed `releases/releases.jsonl`, joined by commit SHA/run/order to `ledger/` records and local issue JSON.',
    'The source release rows have no separate `release_id` field; `product_id` + `version` + `commit_sha` identify each row.',
    'Routing evidence is the model/harness recorded in the matched ledger row; fallback transitions are included only when present in `ledger/routing-switches.jsonl`.',
    'Product issue records are local `.harness/issues/*.json` files, not GitHub Issues API objects.',
    '',
    '| Product | Remote repo | Version | Commit SHA | UTC timestamp | Run | Order | Kind | Issue record | Recorded model / harness / fallback |',
    '|---|---|---|---|---|---|---|---|---|---|',
  ];

  for (const release of releases) {
    const ledger = ledgerRows.find(
      (row) =>
        row.commit_sha === release.commit_sha &&
        row.run_id === release.run_id &&
        row.order_id === release.order_id
    );
    const repo = productById.get(release.product_id)?.repository;
    const issueId = ledger?.issue_id;
    const issuePath = issueId ? `product-issues/${release.product_id}/${issueId}.json` : null;
    const issueLink =
      issuePath && issuePaths.has(issuePath) ? `[${issueId}](./${issuePath})` : issueId ?? 'not recorded';
    const switches = routingRows
      .filter((row) => row.run_id === release.run_id && (!ledger || row.stage === ledger.stage))
      .map((row) => `${row.from_provider}/${row.from_model} -> ${row.to_provider}/${row.to_model}`);
    const route = ledger
      ? `${ledger.model} / ${ledger.harness}${switches.length ? `; fallback ${switches.join('; ')}` : '; no fallback row'}`
      : 'no matching ledger row';
    const repoCell = repo ? `[${repo}](https://github.com/${repo})` : 'local-only / not recorded';
    lines.push(
      `| \`${markdownCell(release.product_id)}\` | ${repoCell} | \`${markdownCell(release.version)}\` | \`${markdownCell(release.commit_sha)}\` | \`${markdownCell(release.timestamp)}\` | \`${markdownCell(release.run_id)}\` | \`${markdownCell(release.order_id)}\` | ${markdownCell(release.kind)} | ${issueLink} | ${markdownCell(route)} |`
    );
  }

  lines.push(
    '',
    '## Product Repository and Local Issue Inventory',
    '',
    'The GitHub repository owner below is read from each product repo `origin` URL. The issue files are local harness records; the harness does not create GitHub Issue objects.',
    '',
    '| Product ID | Remote repo | Local issue IDs |',
    '|---|---|---|'
  );
  for (const product of products.filter((item) => item.repository?.split('/')[0] === 'Hailemichaeltesfaye-bot')) {
    const issueLinks = product.issues.map((issue) => `[${issue.issue_id}](./${issue.path})`).join(', ') || 'none';
    lines.push(
      `| \`${markdownCell(product.product_id)}\` | [${product.repository}](https://github.com/${product.repository}) | ${issueLinks} |`
    );
  }
  return `${lines.join('\n')}\n`;
}

function getMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run') || args.includes('--summary');
  const indexOnly = args.includes('--index-only');
  const workdirArgIdx = args.indexOf('--workdir');
  const workdir = path.resolve(
    workdirArgIdx !== -1 && args[workdirArgIdx + 1]
      ? args[workdirArgIdx + 1]
      : process.env.SIMHOURS_WORKDIR || './workdir'
  );
  const repoRoot = process.cwd();
  const folders: Array<{ name: string; ext: string }> = [
    { name: 'ledger', ext: '.jsonl' },
    { name: 'conversations', ext: '.json' },
    { name: 'deliveries', ext: '.jsonl' },
    { name: 'examiner-reports', ext: '.json' },
  ];

  console.log(`Artifact Exporter (${dryRun ? 'DRY-RUN / SUMMARY ONLY' : 'EXPORTING TO REPO ROOT'})`);
  console.log(`Source workdir: ${workdir}`);
  console.log(`Target repo root: ${repoRoot}\n`);

  if (indexOnly) {
    const index = await createEvidenceIndex(repoRoot);
    await fs.writeFile(path.join(repoRoot, 'evidence-index.json'), `${JSON.stringify(index, null, 2)}\n`, 'utf8');
    console.log(`- evidence-index.json: ${index.files.length} file(s) indexed`);
    return;
  }

  const exportedFolders: Record<string, string[]> = {};
  for (const folder of folders) {
    const files = await copyAndRedactDir(
      path.join(workdir, folder.name),
      path.join(repoRoot, folder.name),
      folder.ext,
      dryRun
    );
    exportedFolders[folder.name] = files;
    console.log(`- ${folder.name}/: ${files.length} file(s) ${dryRun ? 'validated' : 'exported'}`);
  }

  const releasesPath = path.join(workdir, 'releases', 'releases.jsonl');
  const releaseRows = parseJsonl<ReleaseRow>(await fs.readFile(releasesPath, 'utf8'), releasesPath);
  await exportFile(releasesPath, path.join(repoRoot, 'releases', 'releases.jsonl'), dryRun);

  const ledgerDir = path.join(workdir, 'ledger');
  const ledgerRows: LedgerRow[] = [];
  for (const file of exportedFolders.ledger) {
    if (file === 'routing-switches.jsonl') continue;
    const source = path.join(ledgerDir, file);
    ledgerRows.push(...parseJsonl<LedgerRow>(await fs.readFile(source, 'utf8'), source));
  }
  const routingPath = path.join(ledgerDir, 'routing-switches.jsonl');
  const routingRows = exportedFolders.ledger.includes('routing-switches.jsonl')
    ? parseJsonl<JsonRecord>(await fs.readFile(routingPath, 'utf8'), routingPath)
    : [];
  const productEvidence = await exportProductEvidence(workdir, repoRoot, dryRun);
  const holdoutSuites = await exportHoldoutSuites(workdir, repoRoot, dryRun);
  const releaseMarkdown = renderReleases(releaseRows, ledgerRows, routingRows, productEvidence.products);
  if (!dryRun) {
    await fs.writeFile(path.join(repoRoot, 'RELEASES.md'), releaseMarkdown, 'utf8');
    const evidenceIndex = await createEvidenceIndex(repoRoot);
    await fs.writeFile(
      path.join(repoRoot, 'evidence-index.json'),
      `${JSON.stringify(evidenceIndex, null, 2)}\n`,
      'utf8'
    );
  }

  const allLedgerRows = ledgerRows;
  const tokensIn = allLedgerRows.reduce((sum, row) => sum + Number(row.tokens_in || 0), 0);
  const tokensOut = allLedgerRows.reduce((sum, row) => sum + Number(row.tokens_out || 0), 0);
  const costUsd = allLedgerRows.reduce((sum, row) => sum + Number(row.cost_usd || 0), 0);
  const estimatedRows = allLedgerRows.filter((row) => row.estimated_cost).length;
  console.log('\n## Exported evidence counts');
  console.log(`- ledger/: ${exportedFolders.ledger.length} files; ${allLedgerRows.length} stage rows`);
  console.log(`- conversations/: ${exportedFolders.conversations.length} files`);
  console.log(`- deliveries/: ${exportedFolders.deliveries.length} files`);
  console.log(`- examiner-reports/: ${exportedFolders['examiner-reports'].length} files`);
  console.log(`- releases/releases.jsonl: ${releaseRows.length} rows`);
  console.log(`- holdout-checks/: ${holdoutSuites.length} suite files`);
  console.log(`- molds/: ${productEvidence.molds.json} mold.json; ${productEvidence.molds.markdown} MOLD.md`);
  console.log(
    `- product-issues/: ${productEvidence.products.reduce((sum, product) => sum + product.issues.length, 0)} local issue records; ${productEvidence.products.filter((product) => product.repository !== null).length} GitHub remotes`
  );
  console.log(
    `- ledger totals: tokens_in=${tokensIn}; tokens_out=${tokensOut}; cost_usd=${costUsd.toFixed(7)}; estimated_cost rows=${estimatedRows}`
  );

  const deliveryDir = path.join(workdir, 'deliveries');
  console.log('\n## Delivery aggregates (exact source-row counts; median latency in ms)');
  console.log('| Run ID | Rows | Handled | Deferred | Rejected | Median ms | Max ms |');
  console.log('|---|---:|---:|---:|---:|---:|---:|');
  for (const file of exportedFolders.deliveries) {
    const source = path.join(deliveryDir, file);
    const rows = parseJsonl<DeliveryRow>(await fs.readFile(source, 'utf8'), source);
    if (rows.length === 0) continue;
    const count = (status: string) => rows.filter((row) => row.status === status).length;
    const latencies = rows.map((row) => Number(row.latency_ms || 0));
    console.log(
      `| \`${rows[0].run_id}\` | ${rows.length} | ${count('handled')} | ${count('deferred')} | ${count('rejected')} | ${getMedian(latencies)} | ${Math.max(...latencies)} |`
    );
  }

  const reportDir = path.join(workdir, 'examiner-reports');
  console.log('\n## Examiner reports');
  console.log('| Product | Version | Passed | Checks | Mutants killed |');
  console.log('|---|---|---|---:|---:|');
  for (const file of exportedFolders['examiner-reports']) {
    const report = JSON.parse(await fs.readFile(path.join(reportDir, file), 'utf8')) as ExaminerReportRow;
    const total = report.total ?? report.total_checks;
    const mutants = report.mutation_testing
      ? `${report.mutation_testing.killed}/${report.mutation_testing.total_mutants}`
      : report.planted_bugs
        ? `${report.planted_bugs.filter((bug) => bug.caught).length}/${report.planted_bugs.length}`
        : 'not recorded';
    console.log(
      `| \`${report.product_id}\` | \`${report.version}\` | ${report.passed} | ${report.passed_checks}/${total} | ${mutants} |`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
