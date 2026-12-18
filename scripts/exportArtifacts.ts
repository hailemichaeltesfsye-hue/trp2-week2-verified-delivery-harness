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
  note?: string;
}

interface DeliveryRow {
  timestamp: string;
  run_id: string;
  product_id: string;
  request_id: string;
  kind: string;
  virtual_now: string;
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

function redactSecrets(text: string): string {
  return text
    .replace(/swanrun\.v1\.[A-Za-z0-9._-]+/g, '[REDACTED_SWANRUN_TOKEN]')
    .replace(/whsec_[A-Za-z0-9+/=]+/g, '[REDACTED_WHSEC]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_GEMINI_KEY]')
    .replace(/sk-(?:ant-|proj-|or-v1-)?[A-Za-z0-9_-]{16,}/g, '[REDACTED_API_KEY]')
    .replace(/ghp_[A-Za-z0-9]{20,}/g, '[REDACTED_GITHUB_TOKEN]')
    .replace(/x-access-token:[^\s@"\\]+/g, 'x-access-token:[REDACTED]');
}

async function listFilesSafe(dir: string, ext: string): Promise<string[]> {
  try {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && e.name.endsWith(ext))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

async function copyAndRedactDir(srcDir: string, destDir: string, ext: string, dryRun: boolean): Promise<string[]> {
  const files = await listFilesSafe(srcDir, ext);
  if (!dryRun && files.length > 0) {
    await fs.mkdir(destDir, { recursive: true });
  }
  const exported: string[] = [];
  for (const name of files) {
    const raw = await fs.readFile(path.join(srcDir, name), 'utf8');
    const clean = redactSecrets(raw);
    if (!dryRun) {
      await fs.writeFile(path.join(destDir, name), clean, 'utf8');
    }
    exported.push(name);
  }
  return exported;
}

function parseJsonl<T>(raw: string): T[] {
  const rows: T[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      rows.push(JSON.parse(trimmed) as T);
    } catch {
      // skip malformed line
    }
  }
  return rows;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run') || args.includes('--summary');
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

  for (const f of folders) {
    const files = await copyAndRedactDir(path.join(workdir, f.name), path.join(repoRoot, f.name), f.ext, dryRun);
    console.log(`- ${f.name}/: ${files.length} file(s) ${dryRun ? 'found' : 'exported'}`);
  }

  // 1. Ledger stage summary
  const ledgerFiles = await listFilesSafe(path.join(workdir, 'ledger'), '.jsonl');
  const ledgerRows: LedgerRow[] = [];
  for (const file of ledgerFiles) {
    if (file === 'routing-switches.jsonl') continue;
    const raw = await fs.readFile(path.join(workdir, 'ledger', file), 'utf8');
    ledgerRows.push(...parseJsonl<LedgerRow>(raw));
  }

  console.log('\n## Verified Stage Ledger Summary');
  console.log('| Run ID | Order ID | Stage | Model | Tokens (In/Out) | Cost USD | Duration ms | Outcome | Commit SHA |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const r of ledgerRows) {
    console.log(
      `| \`${r.run_id}\` | \`${r.order_id}\` | ${r.stage} | \`${r.model}\` | ${r.tokens_in}/${r.tokens_out} | $${Number(r.cost_usd || 0).toFixed(6)} | ${r.duration_ms} | ${r.outcome} | \`${(r.commit_sha || '').slice(0, 7)}\` |`
    );
  }

  // 2. Releases summary
  let releaseRows: ReleaseRow[] = [];
  try {
    const rawRel = await fs.readFile(path.join(workdir, 'releases', 'releases.jsonl'), 'utf8');
    releaseRows = parseJsonl<ReleaseRow>(rawRel);
  } catch {
    releaseRows = [];
  }

  console.log('\n## Verified Releases & Change Orders');
  console.log('| Product | Version | Commit SHA | Timestamp (UTC) | Run ID | Order ID | Kind |');
  console.log('|---|---|---|---|---|---|---|');
  for (const r of releaseRows) {
    console.log(
      `| \`${r.product_id}\` | \`${r.version}\` | \`${r.commit_sha}\` | \`${r.timestamp}\` | \`${r.run_id}\` | \`${r.order_id}\` | ${r.kind} |`
    );
  }

  // 3. Deliveries summary
  const deliveryFiles = await listFilesSafe(path.join(workdir, 'deliveries'), '.jsonl');
  console.log('\n## Verified Deliveries Summary');
  console.log('| Run ID | Product ID | Total | Handled | Deferred | Rejected | Avg ms | Max ms | Versions |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const file of deliveryFiles) {
    const raw = await fs.readFile(path.join(workdir, 'deliveries', file), 'utf8');
    const rows = parseJsonl<DeliveryRow>(raw);
    if (rows.length === 0) continue;
    const byStatus = { handled: 0, deferred: 0, rejected: 0 };
    const versions = new Set<string>();
    let totalMs = 0;
    let maxMs = 0;
    for (const d of rows) {
      if (d.status === 'handled') byStatus.handled += 1;
      else if (d.status === 'deferred') byStatus.deferred += 1;
      else byStatus.rejected += 1;
      versions.add(d.served_by_version);
      totalMs += Number(d.latency_ms || 0);
      if (Number(d.latency_ms || 0) > maxMs) maxMs = Number(d.latency_ms || 0);
    }
    const avgMs = Math.round(totalMs / rows.length);
    console.log(
      `| \`${rows[0].run_id}\` | \`${rows[0].product_id}\` | ${rows.length} | ${byStatus.handled} | ${byStatus.deferred} | ${byStatus.rejected} | ${avgMs} | ${maxMs} | ${Array.from(versions).join(', ')} |`
    );
  }

  // 4. Examiner reports summary
  const reportFiles = await listFilesSafe(path.join(workdir, 'examiner-reports'), '.json');
  console.log('\n## Verified Examiner & Mutation Audit Reports');
  console.log('| Product ID | Version | Passed | Checks | Money Repeats | Planted Bugs Caught |');
  console.log('|---|---|---|---|---|---|');
  for (const file of reportFiles) {
    const raw = await fs.readFile(path.join(workdir, 'examiner-reports', file), 'utf8');
    const rep = JSON.parse(raw) as ExaminerReportRow;
    const total = rep.total ?? rep.total_checks;
    const bugsCaught = rep.planted_bugs
      ? `${rep.planted_bugs.filter((b) => b.caught).length}/${rep.planted_bugs.length}`
      : rep.mutation_testing
        ? `${rep.mutation_testing.killed}/${rep.mutation_testing.total_mutants}`
        : 'n/a';
    console.log(
      `| \`${rep.product_id}\` | \`${rep.version}\` | ${rep.passed} | ${rep.passed_checks}/${total} | ${rep.money_check_repeats} | ${bugsCaught} |`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
