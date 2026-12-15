import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GitHubBotClient, sanitizeGitHubRepoName } from './githubBot.js';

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
  private readonly githubBot = new GitHubBotClient();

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
      const botOwner = this.githubBot.getConfiguredOwner();
      const gitName = (process.env.HARNESS_GITHUB_GIT_NAME || botOwner || 'Verified Delivery Bot').trim();
      const gitEmail = (
        process.env.HARNESS_GITHUB_GIT_EMAIL ||
        (botOwner ? `${botOwner}@users.noreply.github.com` : 'delivery-bot@users.noreply.github.com')
      ).trim();

      await execFileAsync('git', ['init', '-b', 'main'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.name', gitName], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.email', gitEmail], { cwd: repoDir });

      const remoteUrl = process.env.SIMHOURS_GIT_REMOTE?.trim();
      if (remoteUrl) {
        await execFileAsync('git', ['remote', 'add', 'origin', remoteUrl], { cwd: repoDir }).catch(() => {});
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

    const remoteUrl = process.env.SIMHOURS_GIT_REMOTE?.trim();
    if (remoteUrl) {
      try {
        await execFileAsync('git', ['push', '-u', 'origin', 'HEAD:refs/heads/main'], { cwd: repoDir });
      } catch {
        const branchRef = `HEAD:refs/heads/${params.productId}`;
        await execFileAsync('git', ['push', remoteUrl, branchRef], { cwd: repoDir }).catch(async () => {
          const perProductUrl = `${remoteUrl.replace(/\/+$/, '')}/${params.productId}.git`;
          await execFileAsync('git', ['push', perProductUrl, 'HEAD:refs/heads/main'], { cwd: repoDir }).catch((err) => {
            console.warn(`[git] Push warning for ${params.productId}:`, err instanceof Error ? err.message : err);
          });
        });
      }
    } else if (this.githubBot.isEnabled()) {
      await this.githubBot.pushRepo(repoDir, params.productId);
    }

    return sha;
  }

  async getRepoUrl(productId: string): Promise<string> {
    const sandboxRemote = process.env.SIMHOURS_GIT_REMOTE?.trim();
    if (sandboxRemote) return sandboxRemote;

    if (this.githubBot.isEnabled()) {
      const info = await this.githubBot.ensureRemoteRepo(productId);
      if (info) return info.htmlUrl;
      const owner = this.githubBot.getConfiguredOwner();
      if (owner) {
        return `https://github.com/${owner}/${sanitizeGitHubRepoName(productId)}`;
      }
    }

    const base = process.env.HARNESS_REPO_URL || 'https://github.com/local/harness';
    return `${base}#${productId}`;
  }
}
