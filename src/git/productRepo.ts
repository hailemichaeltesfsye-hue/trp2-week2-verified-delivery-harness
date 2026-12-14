import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);

export interface ProductIssue {
  issue_id: string;
  order_id: string;
  run_id: string;
  kind: 'new_product' | 'change' | 'bugfix';
  title: string;
  status: 'open' | 'closed';
  created_at: string;
  closed_at?: string;
}

export class ProductRepoManager {
  constructor(private readonly workdir: string) {}

  getRepoDir(productId: string): string {
    return path.join(this.workdir, 'products', productId);
  }

  async ensureRepo(productId: string): Promise<string> {
    const repoDir = this.getRepoDir(productId);
    await fs.mkdir(repoDir, { recursive: true });
    const hasGit = await fs
      .stat(path.join(repoDir, '.git'))
      .then(() => true)
      .catch(() => false);

    if (!hasGit) {
      await execFileAsync('git', ['init', '-b', 'main'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.name', 'Copperline Harness'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.email', 'harness@copperline.local'], { cwd: repoDir });
      const remoteUrl = process.env.SIMHOURS_GIT_REMOTE;
      if (remoteUrl) {
        const target = remoteUrl.endsWith('.git') || remoteUrl.includes(productId)
          ? remoteUrl
          : `${remoteUrl.replace(/\/+$/, '')}/${productId}.git`;
        await execFileAsync('git', ['remote', 'add', 'origin', target], { cwd: repoDir }).catch(() => {});
      }
    }
    return repoDir;
  }

  async createIssue(productId: string, issue: ProductIssue): Promise<void> {
    const repoDir = await this.ensureRepo(productId);
    const issuesDir = path.join(repoDir, '.harness', 'issues');
    await fs.mkdir(issuesDir, { recursive: true });
    await fs.writeFile(
      path.join(issuesDir, `${issue.issue_id}.json`),
      JSON.stringify(issue, null, 2),
      'utf8'
    );
  }

  async commitStage(params: {
    productId: string;
    issueId: string;
    runId: string;
    stage: string;
    summary: string;
  }): Promise<string> {
    const repoDir = await this.ensureRepo(params.productId);
    await execFileAsync('git', ['add', '-A'], { cwd: repoDir });
    const msg = `[${params.issueId}] [run:${params.runId}] (${params.stage}) ${params.summary}`;
    await execFileAsync('git', ['commit', '--allow-empty', '-m', msg], { cwd: repoDir });
    const { stdout } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: repoDir });
    const sha = stdout.trim();

    if (process.env.SIMHOURS_GIT_REMOTE) {
      await execFileAsync('git', ['push', '-u', 'origin', 'main'], { cwd: repoDir }).catch((err) => {
        console.warn(`[git] Push warning for ${params.productId}:`, err instanceof Error ? err.message : err);
      });
    }
    return sha;
  }
}
