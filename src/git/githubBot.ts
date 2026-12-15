import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface RemoteRepoInfo {
  owner: string;
  name: string;
  htmlUrl: string;
  cloneUrl: string;
}

export function sanitizeGitHubRepoName(productId: string): string {
  const cleaned = productId
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 95);
  return cleaned || 'trp2-product';
}

export class GitHubBotClient {
  private cachedOwner: string | null = process.env.HARNESS_GITHUB_OWNER?.trim() || null;
  private readonly ensuredRepos = new Map<string, RemoteRepoInfo>();
  private readonly inFlight = new Map<string, Promise<RemoteRepoInfo | null>>();

  isEnabled(): boolean {
    if (process.env.SIMHOURS_GIT_REMOTE?.trim()) return false;
    if (process.env.HARNESS_GITHUB_DISABLE === '1') return false;
    if (process.env.HARNESS_GITHUB_AUTO_PUSH === 'false') return false;
    return Boolean(this.getToken());
  }

  getToken(): string {
    return (process.env.HARNESS_GITHUB_TOKEN || '').trim();
  }

  getConfiguredOwner(): string | null {
    return this.cachedOwner || process.env.HARNESS_GITHUB_OWNER?.trim() || null;
  }

  private headers(token: string): Record<string, string> {
    return {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'trp2-verified-delivery-harness',
      'Content-Type': 'application/json',
    };
  }

  async resolveOwner(): Promise<string | null> {
    if (this.cachedOwner) return this.cachedOwner;
    const token = this.getToken();
    if (!token) return null;

    const res = await fetch('https://api.github.com/user', {
      headers: this.headers(token),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`GitHub /user failed (${res.status})`);
    }
    const data = (await res.json()) as { login?: string };
    if (data.login) {
      this.cachedOwner = data.login;
      return data.login;
    }
    return null;
  }

  async ensureRemoteRepo(productId: string): Promise<RemoteRepoInfo | null> {
    if (!this.isEnabled()) return null;

    const existing = this.ensuredRepos.get(productId);
    if (existing) return existing;

    const pending = this.inFlight.get(productId);
    if (pending) return pending;

    const promise = this.createOrGetRepo(productId).finally(() => {
      this.inFlight.delete(productId);
    });
    this.inFlight.set(productId, promise);
    return promise;
  }

  private async createOrGetRepo(productId: string): Promise<RemoteRepoInfo | null> {
    const token = this.getToken();
    if (!token) return null;

    const repoName = sanitizeGitHubRepoName(productId);
    try {
      const createRes = await fetch('https://api.github.com/user/repos', {
        method: 'POST',
        headers: this.headers(token),
        body: JSON.stringify({
          name: repoName,
          description: `Product repository built autonomously by Verified Delivery Harness (${productId})`,
          private: false,
          auto_init: false,
        }),
        signal: AbortSignal.timeout(15_000),
      });

      if (createRes.status === 201) {
        const data = (await createRes.json()) as {
          owner?: { login?: string };
          name?: string;
          html_url?: string;
          clone_url?: string;
        };
        const owner = data.owner?.login || (await this.resolveOwner()) || 'bot';
        this.cachedOwner = owner;
        const info: RemoteRepoInfo = {
          owner,
          name: data.name || repoName,
          htmlUrl: data.html_url || `https://github.com/${owner}/${repoName}`,
          cloneUrl: data.clone_url || `https://github.com/${owner}/${repoName}.git`,
        };
        this.ensuredRepos.set(productId, info);
        return info;
      }

      if (createRes.status === 422) {
        const owner = await this.resolveOwner();
        if (owner) {
          const getRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}`, {
            headers: this.headers(token),
            signal: AbortSignal.timeout(10_000),
          });
          if (getRes.ok) {
            const data = (await getRes.json()) as {
              name?: string;
              html_url?: string;
              clone_url?: string;
            };
            const info: RemoteRepoInfo = {
              owner,
              name: data.name || repoName,
              htmlUrl: data.html_url || `https://github.com/${owner}/${repoName}`,
              cloneUrl: data.clone_url || `https://github.com/${owner}/${repoName}.git`,
            };
            this.ensuredRepos.set(productId, info);
            return info;
          }
        }
      }

      const body = await createRes.text().catch(() => '');
      console.warn(`[github-bot] Could not ensure repo ${repoName}: HTTP ${createRes.status} ${body.slice(0, 160)}`);
      return null;
    } catch (err) {
      console.warn(
        `[github-bot] Error ensuring repo ${repoName}:`,
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
  }

  async pushRepo(repoDir: string, productId: string): Promise<RemoteRepoInfo | null> {
    const info = await this.ensureRemoteRepo(productId);
    const token = this.getToken();
    if (!info || !token) return null;

    // Keep clean HTTPS URL in .git/config (never embed token in .git/config)
    try {
      await execFileAsync('git', ['remote', 'set-url', 'origin', info.cloneUrl], { cwd: repoDir });
    } catch {
      await execFileAsync('git', ['remote', 'add', 'origin', info.cloneUrl], { cwd: repoDir }).catch(() => {});
    }

    const basic = Buffer.from(`x-access-token:${token}`, 'utf8').toString('base64');
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await execFileAsync(
          'git',
          [
            '-c',
            'credential.helper=',
            '-c',
            `http.https://github.com/.extraheader=AUTHORIZATION: basic ${basic}`,
            'push',
            '-u',
            'origin',
            'HEAD:refs/heads/main',
          ],
          {
            cwd: repoDir,
            env: {
              ...process.env,
              GIT_TERMINAL_PROMPT: '0',
            },
            timeout: 30_000,
          }
        );
        return info;
      } catch (err) {
        const raw = err instanceof Error ? err.message : String(err);
        const safe = raw.split(token).join('***').split(basic).join('***');
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 1500 * attempt));
          continue;
        }
        console.warn(`[github-bot] Push warning for ${productId}:`, safe);
        return info;
      }
    }
    return info;
  }
}
