import { createHash, createHmac, createPublicKey, createVerify, randomBytes } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { structuredPatch } from 'diff';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';

/**
 * A stand-in for the parts of GitHub that Patch uses, for development and tests.
 * It checks what GitHub checks (signatures, PKCE, tokens, comment positions), so
 * code that works here is exercising the real protocol.
 */
type Files = Record<string, string>;
interface Account { id: number; login: string; name: string; avatar_url: string; type: 'User' | 'Organization' }
interface Comment { id: number; path: string; body: string; line: number; start_line?: number; commit_id: string; review?: number }
interface Pull { number: number; title: string; body: string; state: 'open' | 'closed'; merged_at: string | null; user: Account; headRef: string; baseRef: string; fork: boolean; draft: boolean; created_at: string; updated_at: string; reviews: { id: number; body: string; commit_id: string; html_url: string }[]; comments: Comment[] }
interface Repo { id: number; full_name: string; private: boolean; default_branch: string; branches: Map<string, string>; pulls: Pull[]; readers: Set<number>; writers: Set<number> }
interface Installation { id: number; account: Account; permissions: Record<string, string>; repos: Set<number>; suspended_at: string | null }

export interface SimOptions { appUrl: string; webhookSecret: string; appId: string; slug: string; clientId: string; clientSecret: string; privateKey: string }

const sha1 = (s: string) => createHash('sha1').update(s).digest('hex');
const blobSha = (content: string) => createHash('sha1').update(`blob ${Buffer.byteLength(content)}\0`).update(content).digest('hex');
const page = (title: string, body: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>body{font:15px/1.5 system-ui;max-width:760px;margin:40px auto;padding:0 20px;color:#1f2328}header{background:#fff8c5;border:1px solid #d4a72c;padding:8px 12px;border-radius:6px;margin-bottom:24px}button,.btn{font:inherit;padding:8px 16px;border:1px solid #1f883d;background:#1f883d;color:#fff;border-radius:6px;cursor:pointer}pre{background:#f6f8fa;padding:12px;overflow:auto;white-space:pre-wrap}article{border:1px solid #d0d7de;border-radius:6px;padding:12px 16px;margin:12px 0}</style><header>Local GitHub simulator. This is not github.com, and nothing here leaves your machine.</header>${body}`;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

export class GitHubSim {
  readonly app = Fastify({ bodyLimit: 20e6 });
  readonly commits = new Map<string, Files>();
  readonly repos: Repo[] = [];
  readonly installations: Installation[] = [];
  readonly users: Account[] = [];
  readonly deliveries: { event: string; status: number }[] = [];
  url = '';
  /** Set by the dev stack: opens the example pull request, or pushes a commit to it. */
  onOpenExample: (() => Promise<Pull>) | undefined;
  readonly #o: SimOptions;
  #next = 1000;
  readonly #codes = new Map<string, { user: number; challenge: string; redirect: string }>();
  readonly #tokens = new Map<string, { user?: number; installation?: number }>();

  constructor(options: SimOptions) {
    this.#o = options;
    this.#routes();
  }
  id() {
    return this.#next++;
  }
  account(login: string, type: Account['type'] = 'User'): Account {
    const a = { id: this.id(), login, name: login, type, avatar_url: `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#656d76"/></svg>`)}` };
    if (type === 'User') this.users.push(a);
    return a;
  }
  commit(files: Files) {
    const sha = sha1(JSON.stringify(files) + randomBytes(4).toString('hex'));
    this.commits.set(sha, files);
    return sha;
  }
  repo(full_name: string, files: Files, readers: Account[], isPrivate = true, writers = readers): Repo {
    const r: Repo = { id: this.id(), full_name, private: isPrivate, default_branch: 'main', branches: new Map([['main', this.commit(files)]]), pulls: [], readers: new Set(readers.map((u) => u.id)), writers: new Set(writers.map((u) => u.id)) };
    this.repos.push(r);
    return r;
  }
  install(account: Account, repos: Repo[], permissions: Record<string, string> = { contents: 'write', pull_requests: 'write', metadata: 'read' }) {
    const i: Installation = { id: this.id(), account, permissions, repos: new Set(repos.map((r) => r.id)), suspended_at: null };
    this.installations.push(i);
    return i;
  }
  head(r: Repo, ref: string) {
    return r.branches.get(ref)!;
  }

  async deliver(event: string, payload: object, o: { id?: string; secret?: string } = {}) {
    const body = JSON.stringify(payload);
    const res = await fetch(`${this.#o.appUrl}/webhooks/github`, {
      method: 'POST', body,
      headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': o.id ?? crypto.randomUUID(), 'x-hub-signature-256': `sha256=${createHmac('sha256', o.secret ?? this.#o.webhookSecret).update(body).digest('hex')}` },
    });
    this.deliveries.push({ event, status: res.status });
    return res;
  }
  async deliverInstallation(i: Installation, sender: Account, action = 'created') {
    return this.deliver('installation', { action, sender, installation: this.#installation(i), repositories: this.repos.filter((r) => i.repos.has(r.id)).map((r) => this.#repo(r)) });
  }
  async openPull(r: Repo, user: Account, p: { title: string; body?: string; head: string; files: Files; draft?: boolean; fork?: boolean }, deliver = true) {
    r.branches.set(p.head, this.commit(p.files));
    const now = new Date().toISOString();
    const pull: Pull = { number: r.pulls.length + 1, title: p.title, body: p.body ?? '', state: 'open', merged_at: null, user, headRef: p.head, baseRef: 'main', fork: p.fork ?? false, draft: p.draft ?? false, created_at: now, updated_at: now, reviews: [], comments: [] };
    r.pulls.push(pull);
    if (deliver) await this.#pullEvent(r, pull, 'opened');
    return pull;
  }
  async pushTo(r: Repo, pull: Pull, files: Files, deliver = true) {
    r.branches.set(pull.headRef, this.commit(files));
    pull.updated_at = new Date().toISOString();
    if (deliver) await this.#pullEvent(r, pull, 'synchronize');
  }
  async pushMain(r: Repo, files: Files) {
    r.branches.set('main', this.commit(files));
    const i = this.installations.find((x) => x.repos.has(r.id));
    if (i) await this.deliver('push', { ref: 'refs/heads/main', installation: { id: i.id }, repository: this.#repo(r) });
  }
  async #pullEvent(r: Repo, pull: Pull, action: string) {
    const i = this.installations.find((x) => x.repos.has(r.id));
    if (i) await this.deliver('pull_request', { action, sender: pull.user, installation: { id: i.id }, repository: this.#repo(r), pull_request: this.#pull(r, pull) });
  }

  #repo = (r: Repo) => ({ id: r.id, full_name: r.full_name, private: r.private, default_branch: r.default_branch });
  #installation = (i: Installation) => ({ id: i.id, account: i.account, permissions: i.permissions, suspended_at: i.suspended_at });
  #pull(r: Repo, p: Pull) {
    const files = this.#files(r, p);
    return {
      number: p.number, title: p.title, body: p.body, state: p.state, draft: p.draft, merged_at: p.merged_at, user: p.user, created_at: p.created_at, updated_at: p.updated_at,
      head: { sha: this.head(r, p.headRef), ref: p.headRef, repo: { id: p.fork ? r.id + 1 : r.id } }, base: { sha: this.head(r, p.baseRef), ref: p.baseRef, repo: { id: r.id } },
      additions: files.reduce((n, f) => n + f.additions, 0), deletions: files.reduce((n, f) => n + f.deletions, 0), changed_files: files.length,
    };
  }
  #files = (r: Repo, p: Pull) => this.#diff(this.head(r, p.baseRef), this.head(r, p.headRef));
  #diff(from: string, to: string) {
    const base = this.commits.get(from)!, head = this.commits.get(to)!;
    return [...new Set([...Object.keys(base), ...Object.keys(head)])].sort().filter((f) => base[f] !== head[f]).map((filename) => {
      const hunks = structuredPatch('a', 'b', base[filename] ?? '', head[filename] ?? '', '', '', { context: 3 }).hunks;
      // GitHub names the line before an empty range, and the diff package names the line after.
      const patch = hunks.map((h) => `@@ -${h.oldLines ? h.oldStart : h.oldStart - 1},${h.oldLines} +${h.newLines ? h.newStart : h.newStart - 1},${h.newLines} @@\n${h.lines.join('\n')}`).join('\n');
      const count = (c: string) => hunks.reduce((n, h) => n + h.lines.filter((l) => l.startsWith(c)).length, 0);
      return { filename, status: !(filename in base) ? 'added' : !(filename in head) ? 'removed' : 'modified', additions: count('+'), deletions: count('-'), patch };
    });
  }
  /** GitHub's rule: both ends of a comment must be on lines of one hunk. */
  #positionError(r: Repo, p: Pull, c: { path: string; line: number; start_line?: number }) {
    const f = this.#files(r, p).find((x) => x.filename === c.path);
    const ok = f?.patch.split('\n').filter((l) => l.startsWith('@@')).some((l) => {
      const [, start, count] = /\+(\d+),(\d+)/.exec(l)!.map(Number);
      return c.line >= start! && c.line < start! + count! && (c.start_line === undefined || (c.start_line >= start! && c.start_line < c.line));
    });
    return ok ? null : `Line could not be resolved: ${c.path}:${c.start_line ?? ''}-${c.line}`;
  }

  #auth(req: FastifyRequest, reply: FastifyReply, kind: 'user' | 'installation' | 'app') {
    const token = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (kind === 'app') {
      const [h, b, sig] = token.split('.');
      const ok = sig && createVerify('RSA-SHA256').update(`${h}.${b}`).verify(createPublicKey(this.#o.privateKey), sig, 'base64url');
      const claims = ok ? (JSON.parse(Buffer.from(b!, 'base64url').toString()) as { iss: string; exp: number }) : null;
      if (claims?.iss !== this.#o.appId || claims.exp * 1000 < Date.now()) return void reply.code(401).send({ message: 'A JSON web token could not be decoded' });
      return {};
    }
    const t = this.#tokens.get(token);
    if (!t?.[kind]) return void reply.code(401).send({ message: 'Bad credentials' });
    return t;
  }
  #issue(t: { user?: number; installation?: number }) {
    const token = `sim_${randomBytes(16).toString('hex')}`;
    this.#tokens.set(token, t);
    return token;
  }
  revoke(user: Account) {
    for (const [k, v] of this.#tokens) if (v.user === user.id) this.#tokens.delete(k);
  }

  #routes() {
    const { app } = this, o = this.#o;
    app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_, body, done) => done(null, Object.fromEntries(new URLSearchParams(body as string))));
    const html = (reply: FastifyReply, title: string, body: string) => reply.type('text/html').send(page(title, body));

    app.get('/login/oauth/authorize', (req, reply) => {
      const q = req.query as Record<string, string>;
      if (q.client_id !== o.clientId || !q.code_challenge) return reply.code(400).send('bad client');
      return html(reply, 'Authorize', `<h1>Sign in to Patch</h1><p>Choose who to sign in as.</p>${this.users.map((u) => `<form method="post" action="/login/oauth/authorize"><input type="hidden" name="user" value="${u.id}">${['state', 'redirect_uri', 'code_challenge'].map((k) => `<input type="hidden" name="${k}" value="${esc(q[k] ?? '')}">`).join('')}<p><button>Continue as ${esc(u.login)}</button></p></form>`).join('')}`);
    });
    app.post('/login/oauth/authorize', (req, reply) => {
      const b = req.body as Record<string, string>;
      const code = randomBytes(10).toString('hex');
      this.#codes.set(code, { user: Number(b.user), challenge: b.code_challenge!, redirect: b.redirect_uri! });
      return reply.redirect(`${b.redirect_uri}?code=${code}&state=${encodeURIComponent(b.state!)}`);
    });
    app.post('/login/oauth/access_token', (req) => {
      const b = req.body as Record<string, string>;
      const c = this.#codes.get(b.code ?? '');
      this.#codes.delete(b.code ?? '');
      if (!c || b.client_secret !== o.clientSecret || b.redirect_uri !== c.redirect || createHash('sha256').update(b.code_verifier ?? '').digest('base64url') !== c.challenge) return { error: 'bad_verification_code' };
      return { access_token: this.#issue({ user: c.user }), token_type: 'bearer' };
    });
    app.get('/apps/:slug/installations/new', (req, reply) => {
      const { state } = req.query as { state: string };
      return html(reply, 'Install', `<h1>Install Patch</h1><p>Patch will be able to read code and write to pull requests in these repositories:</p><ul>${this.repos.map((r) => `<li>${esc(r.full_name)}</li>`).join('')}</ul><form method="post"><input type="hidden" name="state" value="${esc(state ?? '')}"><button>Install</button></form>`);
    });
    app.post('/apps/:slug/installations/new', async (req, reply) => {
      // The simulator has no session of its own, so the first user is the one installing.
      const user = this.users[0]!;
      let i = this.installations[0];
      if (!i) {
        i = this.install(this.#orgOf(this.repos[0]!), this.repos);
        await this.deliverInstallation(i, user);
      }
      return reply.redirect(`${o.appUrl}/api/install/callback?installation_id=${i.id}&setup_action=install&state=${encodeURIComponent((req.body as { state: string }).state)}`);
    });

    app.get('/user', (req, reply) => {
      const t = this.#auth(req, reply, 'user');
      return t && this.users.find((u) => u.id === t.user);
    });
    const visible = (user: number, i: Installation) => this.repos.filter((r) => i.repos.has(r.id) && r.readers.has(user));
    app.get('/user/installations', (req, reply) => {
      const t = this.#auth(req, reply, 'user');
      return t && { installations: this.installations.filter((i) => i.account.id === t.user || visible(t.user!, i).length).map(this.#installation) };
    });
    app.get('/user/installations/:id/repositories', (req, reply) => {
      const t = this.#auth(req, reply, 'user');
      const i = this.installations.find((x) => x.id === Number((req.params as { id: string }).id));
      return t && i && { repositories: visible(t.user!, i).map(this.#repo) };
    });
    app.post('/app/installations/:id/access_tokens', (req, reply) => {
      const id = Number((req.params as { id: string }).id);
      if (!this.#auth(req, reply, 'app')) return;
      if (!this.installations.some((i) => i.id === id)) return reply.code(404).send({ message: 'Not Found' });
      return { token: this.#issue({ installation: id }), expires_at: new Date(Date.now() + 3600e3).toISOString() };
    });
    app.delete('/app/installations/:id', async (req, reply) => {
      if (!this.#auth(req, reply, 'app')) return;
      const at = this.installations.findIndex((i) => i.id === Number((req.params as { id: string }).id));
      if (at < 0) return reply.code(404).send({ message: 'Not Found' });
      const [i] = this.installations.splice(at, 1);
      void this.deliverInstallation(i!, this.users[0]!, 'deleted').catch(() => {});
      return reply.code(204).send();
    });

    // Everything below needs an installation token for a repository in that installation.
    type P = { owner: string; name: string; '*': string; n: string; sha: string; range: string };
    const withRepo = (write: string | null, fn: (r: Repo, req: FastifyRequest<{ Params: P }>, reply: FastifyReply) => unknown) => (req: FastifyRequest, reply: FastifyReply) => {
      const t = this.#auth(req, reply, 'installation');
      if (!t) return reply;
      const p = req.params as P;
      const i = this.installations.find((x) => x.id === t.installation);
      const r = this.repos.find((x) => x.full_name === `${p.owner}/${p.name}` && i?.repos.has(x.id));
      if (!r) return reply.code(404).send({ message: 'Not Found' });
      if (write && i!.permissions[write] !== 'write') return reply.code(403).send({ message: 'Resource not accessible by integration' });
      return fn(r, req as FastifyRequest<{ Params: P }>, reply);
    };
    const R = '/repos/:owner/:name';
    const pullOf = (r: Repo, req: FastifyRequest<{ Params: P }>) => r.pulls.find((p) => p.number === Number(req.params.n))!;
    const at = (r: Repo, ref: string) => this.commits.get(r.branches.get(ref) ?? ref);
    const paged = <T>(req: FastifyRequest, items: T[]) => {
      const q = req.query as { page?: string; per_page?: string };
      const size = Number(q.per_page ?? 30), n = Number(q.page ?? 1);
      return items.slice((n - 1) * size, n * size);
    };
    app.get(R, (req, reply) => {
      const user = this.#tokens.get(req.headers.authorization?.replace(/^Bearer /, '') ?? '')?.user;
      if (!user) return withRepo(null, (r) => this.#repo(r))(req, reply);
      const p = req.params as P, r = this.repos.find((x) => x.full_name === `${p.owner}/${p.name}` && x.readers.has(user));
      return r ? { ...this.#repo(r), permissions: { pull: true, push: r.writers.has(user) } } : reply.code(404).send({ message: 'Not Found' });
    });
    app.get(`${R}/compare/:range`, withRepo(null, (_, req) => {
      const [base, head] = req.params.range.split('...');
      return { files: this.#diff(base!, head!) };
    }));
    app.get('/zen', () => 'Simulated.');
    app.get(`${R}/pulls`, withRepo(null, (r, req) => paged(req, [...r.pulls].reverse().filter((p) => (req.query as { state: string }).state === 'all' || p.state === 'open').map((p) => this.#pull(r, p)))));
    app.get(`${R}/pulls/:n`, withRepo(null, (r, req) => this.#pull(r, pullOf(r, req))));
    app.get(`${R}/pulls/:n/files`, withRepo(null, (r, req) => paged(req, this.#files(r, pullOf(r, req)))));
    app.get(`${R}/pulls/:n/reviews`, withRepo(null, (r, req) => paged(req, pullOf(r, req).reviews)));
    app.post(`${R}/pulls/:n/reviews`, withRepo('pull_requests', (r, req, reply) => {
      const p = pullOf(r, req), b = req.body as { body: string; commit_id: string; comments: Comment[] };
      const errors = b.comments.flatMap((c) => this.#positionError(r, p, c) ?? []);
      if (errors.length) return reply.code(422).send({ message: 'Unprocessable Entity', errors });
      const id = this.id();
      const review = { id, body: b.body, commit_id: b.commit_id, html_url: `${this.url}/${r.full_name}/pull/${p.number}#review-${id}` };
      p.reviews.push(review);
      p.comments.push(...b.comments.map((c) => ({ ...c, id: this.id(), commit_id: b.commit_id, review: id })));
      return review;
    }));
    app.post(`${R}/pulls/:n/comments`, withRepo('pull_requests', (r, req, reply) => {
      const p = pullOf(r, req), c = req.body as Comment;
      const error = this.#positionError(r, p, c);
      if (error) return reply.code(422).send({ message: 'Unprocessable Entity', errors: [error] });
      const id = this.id();
      p.comments.push({ ...c, id });
      return { id, html_url: `${this.url}/${r.full_name}/pull/${p.number}#comment-${id}` };
    }));
    app.post(`${R}/pulls`, withRepo('pull_requests', (r, req) => {
      const b = req.body as { title: string; body: string; head: string; base: string };
      const now = new Date().toISOString();
      const p: Pull = { number: r.pulls.length + 1, title: b.title, body: b.body, state: 'open', merged_at: null, user: { id: 0, login: 'patch-dev[bot]', name: 'Patch', avatar_url: '', type: 'User' }, headRef: b.head, baseRef: b.base, fork: false, draft: false, created_at: now, updated_at: now, reviews: [], comments: [] };
      r.pulls.push(p);
      return { number: p.number, html_url: `${this.url}/${r.full_name}/pull/${p.number}` };
    }));
    app.get(`${R}/contents/*`, withRepo(null, (r, req, reply) => {
      const content = at(r, (req.query as { ref: string }).ref)?.[req.params['*']];
      if (content === undefined) return reply.code(404).send({ message: 'Not Found' });
      return req.headers.accept?.includes('raw') ? reply.type('application/vnd.github.raw+json; charset=utf-8').send(content) : { sha: blobSha(content), content: Buffer.from(content).toString('base64') };
    }));
    app.put(`${R}/contents/*`, withRepo('contents', (r, req, reply) => {
      const b = req.body as { branch: string; content: string; sha: string };
      const files = at(r, b.branch), path = req.params['*'];
      if (!files) return reply.code(404).send({ message: 'Branch not found' });
      if (blobSha(files[path] ?? '') !== b.sha) return reply.code(409).send({ message: 'sha does not match' });
      r.branches.set(b.branch, this.commit({ ...files, [path]: Buffer.from(b.content, 'base64').toString() }));
      return {};
    }));
    app.get(`${R}/git/ref/heads/*`, withRepo(null, (r, req, reply) => {
      const sha = r.branches.get(req.params['*']);
      return sha ? { object: { sha } } : reply.code(404).send({ message: 'Not Found' });
    }));
    app.post(`${R}/git/refs`, withRepo('contents', (r, req, reply) => {
      const b = req.body as { ref: string; sha: string }, name = b.ref.replace('refs/heads/', '');
      if (r.branches.has(name)) return reply.code(422).send({ message: 'Reference already exists' });
      r.branches.set(name, b.sha);
      return {};
    }));
    app.get(`${R}/git/trees/:sha`, withRepo(null, (_, req) => ({ truncated: false, tree: Object.entries(this.commits.get(req.params.sha)!).map(([path, c]) => ({ path, type: 'blob', mode: '100644', sha: blobSha(c), size: Buffer.byteLength(c) })) })));
    app.get(`${R}/git/blobs/:sha`, withRepo(null, (_, req, reply) => {
      for (const files of this.commits.values()) for (const c of Object.values(files)) if (blobSha(c) === req.params.sha) return { content: Buffer.from(c).toString('base64') };
      return reply.code(404).send({ message: 'Not Found' });
    }));
    app.get(`${R}/tarball/:sha`, withRepo(null, (_, req, reply) => reply.type('application/gzip').send(gzipSync(tar(this.commits.get(req.params.sha)!)))));

    app.get('/', (_, reply) => html(reply, 'Simulated GitHub', `<h1>Simulated GitHub</h1>${this.repos.map((r) => `<h2>${esc(r.full_name)}</h2><ul>${r.pulls.map((p) => `<li><a href="/${esc(r.full_name)}/pull/${p.number}">#${p.number} ${esc(p.title)}</a> (${p.state}, ${p.comments.length} comments)</li>`).join('') || '<li>No pull requests</li>'}</ul>`).join('')}${this.onOpenExample ? '<form method="post" action="/example"><button>Open the example pull request</button></form><p>Press it again to push a commit that fixes one of the two bugs.</p>' : ''}`));
    app.post('/example', async (_, reply) => {
      if (!this.onOpenExample) return reply.code(404).send('Not found');
      const pull = await this.onOpenExample(), r = this.repos.find((x) => x.pulls.includes(pull))!;
      return reply.redirect(`/${r.full_name}/pull/${pull.number}`, 303);
    });
    app.get('/:owner/:name/pull/:n', (req, reply) => {
      const p = req.params as P;
      const r = this.repos.find((x) => x.full_name === `${p.owner}/${p.name}`), pull = r?.pulls.find((x) => x.number === Number(p.n));
      if (!pull) return reply.code(404).send('Not found');
      return html(reply, pull.title, `<h1>${esc(pull.title)} #${pull.number}</h1><p>${esc(r!.full_name)}: ${esc(pull.headRef)} into ${esc(pull.baseRef)}</p>${pull.reviews.map((x) => `<article><b>patch-dev[bot]</b> reviewed<pre>${esc(x.body)}</pre></article>`).join('')}${pull.comments.map((c) => `<article><code>${esc(c.path)}:${c.start_line ? `${c.start_line}-` : ''}${c.line}</code><pre>${esc(c.body)}</pre></article>`).join('')}<h2>Files</h2>${this.#files(r!, pull).map((f) => `<h3><code>${esc(f.filename)}</code></h3><pre>${esc(f.patch)}</pre>`).join('')}`);
    });
  }
  #orgs = new Map<string, Account>();
  #orgOf(r: Repo) {
    const login = r.full_name.split('/')[0]!;
    if (!this.#orgs.has(login)) this.#orgs.set(login, this.users.find((u) => u.login === login) ?? this.account(login, 'Organization'));
    return this.#orgs.get(login)!;
  }

  async listen(port = 0) {
    this.url = (await this.app.listen({ port, host: '127.0.0.1' })).replace('0.0.0.0', '127.0.0.1');
    return this.url;
  }
}

function tar(files: Files) {
  const blocks = Object.entries(files).flatMap(([path, content]) => {
    const h = Buffer.alloc(512), body = Buffer.from(content);
    h.write(`repo-abc/${path}`.slice(0, 100), 0);
    h.write(body.length.toString(8).padStart(11, '0'), 124);
    h.write('0', 156);
    return [h, body, Buffer.alloc((512 - (body.length % 512)) % 512)];
  });
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}
