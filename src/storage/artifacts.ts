import fs from 'node:fs/promises';
import path from 'node:path';

export interface LedgerEntry {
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
  outcome: 'ok' | 'failed' | 'skipped';
  commit_sha: string;
  issue_id?: string;
  note?: string;
}

export interface ConversationTurn {
  timestamp: string;
  order_id: string;
  person_id: string;
  question: string;
  answer: unknown;
}

export interface DeliveryLogEntry {
  timestamp: string;
  run_id: string;
  product_id: string;
  request_id: string;
  kind: string;
  virtual_now: string;
  served_by_version: string;
  status: 'handled' | 'deferred' | 'rejected';
  latency_ms: number;
  summary: string;
}

export interface ReleaseLogEntry {
  product_id: string;
  version: string;
  commit_sha: string;
  timestamp: string;
  run_id: string;
  order_id: string;
  kind: 'new_product' | 'change';
}

export class ArtifactStore {
  constructor(private readonly workdir: string) {}

  private async appendJsonl(subDir: string, filename: string, row: unknown): Promise<void> {
    const dir = path.join(this.workdir, subDir);
    await fs.mkdir(dir, { recursive: true });
    await fs.appendFile(path.join(dir, filename), JSON.stringify(row) + '\n', 'utf8');
  }

  async recordLedger(entry: LedgerEntry): Promise<void> {
    await this.appendJsonl('ledger', `${entry.run_id}.jsonl`, entry);
  }

  async recordDelivery(entry: DeliveryLogEntry): Promise<void> {
    await this.appendJsonl('deliveries', `${entry.run_id}.jsonl`, entry);
  }

  async saveConversation(
    runId: string,
    orderId: string,
    productId: string,
    brief: unknown,
    turns: ConversationTurn[]
  ): Promise<string> {
    const dir = path.join(this.workdir, 'conversations');
    await fs.mkdir(dir, { recursive: true });
    const filePath = path.join(dir, `${runId}-${orderId}.json`);
    await fs.writeFile(
      filePath,
      JSON.stringify({ run_id: runId, order_id: orderId, product_id: productId, brief, turns }, null, 2),
      'utf8'
    );
    return filePath;
  }

  async recordRelease(entry: ReleaseLogEntry): Promise<void> {
    await this.appendJsonl('releases', 'releases.jsonl', entry);
    const mdPath = path.join(this.workdir, 'RELEASES.md');
    const exists = await fs
      .stat(mdPath)
      .then(() => true)
      .catch(() => false);
    if (!exists) {
      await fs.writeFile(
        mdPath,
        '# Releases\n\n| Product | Version | Commit | Time | Run ID | Order ID | Kind |\n|---|---|---|---|---|---|---|\n',
        'utf8'
      );
    }
    const line = `| ${entry.product_id} | ${entry.version} | \`${entry.commit_sha}\` | ${entry.timestamp} | \`${entry.run_id}\` | \`${entry.order_id}\` | ${entry.kind} |\n`;
    await fs.appendFile(mdPath, line, 'utf8');
  }
}
