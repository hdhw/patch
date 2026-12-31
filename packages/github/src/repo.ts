import { type GitHubClient, GitHubError } from './client.ts';
import { readTarball } from './tar.ts';
import type { GhPull, GhPullFile, GhReviewComment, GhTreeEntry } from './types.ts';

const enc = (path: string) => path.split('/').map(encodeURIComponent).join('/');
const nullOn404 = (e: unknown) => {
  if (e instanceof GitHubError && e.status === 404) return null;
  throw e;
};

/** The repository operations Patch uses. There is deliberately no merge and no write to an existing branch. */
export class RepoApi {
  readonly #gh: GitHubClient;
  readonly #base: string;
  constructor(gh: GitHubClient, fullName: string) {
    this.#gh = gh;
    this.#base = `/repos/${enc(fullName)}`;
  }

  info() {
    return this.#gh.json<{ id: number; full_name: string; private: boolean; default_branch: string }>(this.#base);
  }
  pull(number: number) {
    return this.#gh.json<GhPull>(`${this.#base}/pulls/${number}`);
  }
  pulls(state: 'open' | 'all', max = 200) {
    return this.#gh.all<GhPull>(`${this.#base}/pulls?state=${state}&sort=updated&direction=desc`, { max });
  }
  pullFiles(number: number) {
    return this.#gh.all<GhPullFile>(`${this.#base}/pulls/${number}/files`);
  }
  /** The same diff a pull request shows: from the merge base to `head`. GitHub returns at most 300 files. */
  async compare(base: string, head: string) {
    return (await this.#gh.json<{ files?: GhPullFile[] }>(`${this.#base}/compare/${base}...${head}`)).files ?? [];
  }

  async file(path: string, ref: string): Promise<string | null> {
    const res = await this.#gh.raw(`${this.#base}/contents/${enc(path)}?ref=${encodeURIComponent(ref)}`, { accept: 'application/vnd.github.raw+json' }).catch(nullOn404);
    // A directory or submodule answers with JSON even when raw is requested.
    if (!res || res.headers.get('content-type')?.includes('application/json')) return (await res?.body?.cancel(), null);
    return res.text();
  }
  async blob(sha: string) {
    const b = await this.#gh.json<{ content: string }>(`${this.#base}/git/blobs/${sha}`);
    return Buffer.from(b.content, 'base64');
  }
  async headOf(branch: string) {
    return (await this.#gh.json<{ object: { sha: string } }>(`${this.#base}/git/ref/heads/${enc(branch)}`)).object.sha;
  }
  tree(sha: string) {
    return this.#gh.json<{ tree: GhTreeEntry[]; truncated: boolean }>(`${this.#base}/git/trees/${sha}?recursive=1`);
  }
  /** Reads the wanted files from one archive request. Nothing is written to disk. */
  async tarball(sha: string, want: (path: string, size: number) => boolean, maxBytes: number) {
    return readTarball((await this.#gh.raw(`${this.#base}/tarball/${sha}`)).body!, want, maxBytes);
  }

  createReview(number: number, review: { commit_id: string; body: string; comments: GhReviewComment[] }) {
    return this.#gh.json<{ id: number; html_url: string }>(`${this.#base}/pulls/${number}/reviews`, { method: 'POST', body: { ...review, event: 'COMMENT' } });
  }
  reviews(number: number) {
    return this.#gh.all<{ id: number; body: string | null; html_url: string }>(`${this.#base}/pulls/${number}/reviews`);
  }
  createComment(number: number, comment: GhReviewComment & { commit_id: string }) {
    return this.#gh.json<{ id: number; html_url: string }>(`${this.#base}/pulls/${number}/comments`, { method: 'POST', body: comment });
  }

  async createBranch(name: string, sha: string) {
    await this.#gh.json(`${this.#base}/git/refs`, { method: 'POST', body: { ref: `refs/heads/${name}`, sha } });
  }
  async commitFile(p: { branch: `patch/fix-${string}`; path: string; content: string; message: string }) {
    const current = await this.#gh.json<{ sha: string }>(`${this.#base}/contents/${enc(p.path)}?ref=${encodeURIComponent(p.branch)}`);
    await this.#gh.json(`${this.#base}/contents/${enc(p.path)}`, {
      method: 'PUT', body: { branch: p.branch, message: p.message, sha: current.sha, content: Buffer.from(p.content).toString('base64') },
    });
  }
  createPull(p: { title: string; body: string; head: string; base: string }) {
    return this.#gh.json<{ number: number; html_url: string }>(`${this.#base}/pulls`, { method: 'POST', body: p });
  }
}
