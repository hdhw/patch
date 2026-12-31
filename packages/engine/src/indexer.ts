import { posix } from 'node:path';
import { NoModelError } from '@patch/ai';
import { mergeSettings, pathFilter, redact, safeError } from '@patch/core';
import { and, chunks, type Db, eq, fileEdges, inArray, isNull, ne, or, organizations, repoFiles, type RepoProfile, repositories, sql, symbols } from '@patch/db';
import type { RepoApi } from '@patch/github';
import { isCode, languageOf } from './languages.ts';
import { type Dependency, parseManifest } from './manifests.ts';
import { chunkFile, analyze } from './parse.ts';
import { importResolver } from './resolve.ts';
import type { Services } from './services.ts';

const MAX_FILES = 10_000, MAX_FILE_BYTES = 400_000, MAX_ARCHIVE_BYTES = 1_500_000_000, SMALL_CHANGE = 60, EMBED_BATCH = 64;
const MANIFEST = /(^|\/)(package\.json|requirements[^/]*\.txt|pyproject\.toml|go\.mod|Cargo\.toml)$/;

export async function pooled<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  }));
  return out;
}

/**
 * Brings the stored index in line with the default branch. Files are compared by
 * Git blob hash, so only new and changed files are downloaded and parsed.
 */
export async function indexRepo(s: Services, repoId: string) {
  for (let round = 0; round < 3; round++) if (!(await indexOnce(s, repoId))) return;
}

async function indexOnce(s: Services, repoId: string): Promise<boolean> {
  const [row] = await s.db.select({ repo: repositories, org: organizations }).from(repositories).innerJoin(organizations, eq(repositories.orgId, organizations.id)).where(eq(repositories.id, repoId));
  if (!row?.repo.enabled || !row.org.installationId) return false;
  const { repo, org } = row;
  const started = Date.now();
  await s.db.update(repositories).set({ indexStatus: 'running', indexError: null }).where(eq(repositories.id, repoId));
  const api = s.repo(repo, org.installationId!);
  const info = await api.info();
  let sha: string;
  try {
    sha = await api.headOf(info.default_branch);
  } catch (e) {
    // A repository without commits has no branch yet.
    if ((e as { status?: number }).status !== 404 && (e as { status?: number }).status !== 409) throw e;
    await s.db.update(repositories).set({ indexStatus: 'none', indexError: 'The repository has no commits yet' }).where(eq(repositories.id, repoId));
    return false;
  }

  const { settings } = mergeSettings(repo.settings, await api.file('.patch.yml', sha));
  const allowed = pathFilter(settings.excludedPaths);
  const { tree, truncated } = await api.tree(sha);
  const eligible = tree.filter((t) => t.type === 'blob' && t.mode !== '120000' && (t.size ?? 0) <= MAX_FILE_BYTES && languageOf(t.path) && allowed(t.path));
  const wanted = eligible.slice(0, MAX_FILES);
  const known = await s.db.select({ id: repoFiles.id, path: repoFiles.path, blobSha: repoFiles.blobSha }).from(repoFiles).where(eq(repoFiles.repoId, repoId));
  const current = new Map(wanted.map((t) => [t.path, t]));
  const knownByPath = new Map(known.map((k) => [k.path, k]));
  const gone = known.filter((k) => !current.has(k.path)).map((k) => k.id);
  const changed = wanted.filter((t) => knownByPath.get(t.path)?.blobSha !== t.sha);

  for (let i = 0; i < gone.length; i += 1000) await s.db.delete(repoFiles).where(inArray(repoFiles.id, gone.slice(i, i + 1000)));

  let contents: Map<string, Buffer>;
  if (changed.length <= SMALL_CHANGE) contents = new Map(await pooled(changed, 8, async (t) => [t.path, await api.blob(t.sha)] as const));
  else {
    const need = new Set(changed.map((c) => c.path));
    contents = await api.tarball(sha, (p) => need.has(p), MAX_ARCHIVE_BYTES);
  }

  const resolve = importResolver(current.keys());
  let skipped = 0;
  for (const t of changed) {
    const raw = contents.get(t.path);
    contents.delete(t.path);
    if (!raw || raw.subarray(0, 8000).includes(0)) {
      skipped++;
      continue;
    }
    await storeFile(s.db, repoId, t.path, t.sha, redact(raw.toString('utf8')), resolve);
  }
  if (gone.length || changed.length) await refreshEdges(s.db, repoId, resolve);

  const embedded = await embedChunks(s, org.id, repoId);
  const profile = await buildProfile(s.db, repoId, [...current.keys()]);
  const count = async (t: typeof symbols | typeof chunks | typeof repoFiles) => (await s.db.select({ n: sql<number>`count(*)::int` }).from(t).where(eq(t.repoId, repoId)))[0]!.n;
  const [files, symbolCount, chunkCount] = await Promise.all([count(repoFiles), count(symbols), count(chunks)]);
  await s.db.update(repositories).set({
    fullName: info.full_name, private: info.private, defaultBranch: info.default_branch, profile, indexStatus: 'ready', indexedSha: sha, indexedAt: new Date(),
    indexStats: { files, reindexed: changed.length - skipped, skipped, symbols: symbolCount, chunks: chunkCount, embedded, durationMs: Date.now() - started, truncated: truncated || eligible.length > wanted.length },
  }).where(eq(repositories.id, repoId));
  s.log.info({ repoId, files, reindexed: changed.length, removed: gone.length, ms: Date.now() - started }, 'repository indexed');
  // A push during the run found its job ID taken, so look again before finishing.
  return (await api.headOf(info.default_branch)) !== sha;
}

async function storeFile(db: Db, repoId: string, path: string, blobSha: string, content: string, resolve: ReturnType<typeof importResolver>) {
  const a = await analyze(path, content);
  const pieces = chunkFile(content, a.symbols);
  await db.transaction(async (tx) => {
    await tx.delete(repoFiles).where(and(eq(repoFiles.repoId, repoId), eq(repoFiles.path, path)));
    const [file] = await tx.insert(repoFiles).values({ repoId, path, blobSha, language: a.language?.name ?? null, bytes: Buffer.byteLength(content), lines: content.split('\n').length }).returning({ id: repoFiles.id });
    const ref = { repoId, fileId: file!.id };
    for (let i = 0; i < a.symbols.length; i += 500) await tx.insert(symbols).values(a.symbols.slice(i, i + 500).map((x) => ({ ...ref, ...x })));
    for (let i = 0; i < pieces.length; i += 200) await tx.insert(chunks).values(pieces.slice(i, i + 200).map((x) => ({ ...ref, ...x })));
    if (a.imports.length) await tx.insert(fileEdges).values(a.imports.slice(0, 500).map((specifier) => ({ ...ref, specifier, toPath: resolve(path, specifier, a.language!) }))).onConflictDoNothing();
  });
}

/** An added or deleted file can change where an unchanged file's imports lead. */
async function refreshEdges(db: Db, repoId: string, resolve: ReturnType<typeof importResolver>) {
  const rows = await db.select({ fileId: fileEdges.fileId, specifier: fileEdges.specifier, toPath: fileEdges.toPath, path: repoFiles.path }).from(fileEdges).innerJoin(repoFiles, eq(fileEdges.fileId, repoFiles.id)).where(eq(fileEdges.repoId, repoId));
  for (const r of rows) {
    const toPath = resolve(r.path, r.specifier, languageOf(r.path)!);
    if (toPath !== r.toPath) await db.update(fileEdges).set({ toPath }).where(and(eq(fileEdges.fileId, r.fileId), eq(fileEdges.specifier, r.specifier)));
  }
}

/** Semantic search is optional: without an embedding model, search uses symbols and text. */
async function embedChunks(s: Services, orgId: string, repoId: string): Promise<number> {
  let done = 0;
  try {
    const { targets } = await s.ai.route(orgId, 'embedding');
    const wanted = `${targets[0]!.provider.id}:${targets[0]!.model.model}`;
    for (;;) {
      const batch = await s.db.select({ id: chunks.id, content: chunks.content, path: repoFiles.path }).from(chunks).innerJoin(repoFiles, eq(chunks.fileId, repoFiles.id))
        .where(and(eq(chunks.repoId, repoId), or(isNull(chunks.embeddingModel), ne(chunks.embeddingModel, wanted)))).limit(EMBED_BATCH);
      if (!batch.length) break;
      const { vectors, model } = await s.ai.embed({ orgId, repoId, label: 'index' }, batch.map((b) => `${b.path}\n${b.content}`.slice(0, 6000)));
      // A fallback model produces vectors in a different space. Mixing them would make search meaningless.
      if (model !== wanted) throw new Error('The primary embedding model is unavailable');
      await s.db.transaction(async (tx) => {
        for (const [i, b] of batch.entries()) await tx.update(chunks).set({ embedding: vectors[i]!, embeddingModel: model }).where(eq(chunks.id, b.id));
      });
      done += batch.length;
    }
  } catch (e) {
    if (!(e instanceof NoModelError)) s.log.warn({ repoId, err: safeError(e) }, 'embedding stopped, search continues without the remaining chunks');
  }
  return done;
}

async function buildProfile(db: Db, repoId: string, paths: string[]): Promise<RepoProfile> {
  const inRepo = eq(repoFiles.repoId, repoId);
  const languages = await db.select({ name: sql<string>`coalesce(${repoFiles.language}, 'Other')`, files: sql<number>`count(*)::int`, bytes: sql<number>`sum(${repoFiles.bytes})::int` }).from(repoFiles).where(inRepo).groupBy(repoFiles.language).orderBy(sql`sum(${repoFiles.bytes}) desc`);
  const areas = await db.select({ path: sql<string>`case when position('/' in ${repoFiles.path}) = 0 then '.' else split_part(${repoFiles.path}, '/', 1) end`, files: sql<number>`count(distinct ${repoFiles.id})::int`, symbols: sql<number>`count(${symbols.id})::int` })
    .from(repoFiles).leftJoin(symbols, eq(symbols.fileId, repoFiles.id)).where(inRepo).groupBy(sql`1`).orderBy(sql`2 desc`).limit(20);
  const keyFiles = await db.select({ path: sql<string>`${fileEdges.toPath}`, importedBy: sql<number>`count(*)::int` }).from(fileEdges).where(and(eq(fileEdges.repoId, repoId), sql`${fileEdges.toPath} is not null`)).groupBy(fileEdges.toPath).orderBy(sql`2 desc`).limit(15);

  const text = async (where: ReturnType<typeof and>, limit: number) => {
    const rows = await db.select({ path: repoFiles.path, content: chunks.content, start: chunks.startLine }).from(chunks).innerJoin(repoFiles, eq(chunks.fileId, repoFiles.id)).where(and(inRepo, where)).orderBy(repoFiles.path, chunks.startLine).limit(limit);
    const files = new Map<string, string>();
    for (const r of rows) files.set(r.path, files.has(r.path) ? `${files.get(r.path)}\n${r.content}` : r.content);
    return files;
  };
  const manifests = paths.filter((p) => MANIFEST.test(p)).slice(0, 50);
  const dependencies: Dependency[] = manifests.length ? [...(await text(inArray(repoFiles.path, manifests), 2000))].flatMap(([p, c]) => parseManifest(p, c)) : [];
  const main = languages.find((l) => !['Documentation', 'Configuration', 'Other'].includes(l.name))?.name;
  const sample = main ? await text(eq(repoFiles.language, main), 60) : new Map<string, string>();
  return {
    languages, areas, keyFiles,
    dependencies: dependencies.map(({ line: _, ...d }) => d).slice(0, 500),
    conventions: main ? conventions(main, sample, paths) : [],
    entryPoints: paths.filter((p) => isCode(languageOf(p)) && /(^|\/)(main|index|app|server|cli|manage|__main__)\.\w+$/.test(p) && p.split('/').length <= 4).slice(0, 15),
  };
}

/** Counted from the code, not guessed. A habit is reported only when most of the sample follows it. */
export function conventions(language: string, sample: Map<string, string>, paths: string[]): string[] {
  const out: string[] = [];
  const lines = [...sample.values()].flatMap((c) => c.split('\n'));
  const vote = (label: string, options: Record<string, number>) => {
    const total = Object.values(options).reduce((a, b) => a + b, 0);
    const [name, n] = Object.entries(options).sort((a, b) => b[1] - a[1])[0]!;
    if (total >= 10 && n / total >= 0.7) out.push(`${label}: ${name} (${Math.round((n / total) * 100)}% of ${language} sample)`);
  };
  const steps: Record<string, number> = { tabs: 0, '2 spaces': 0, '4 spaces': 0 };
  for (let i = 1; i < lines.length; i++) {
    if (/^\t/.test(lines[i]!)) steps.tabs!++;
    const step = /^ */.exec(lines[i]!)![0].length - /^ */.exec(lines[i - 1]!)![0].length;
    if (step === 2) steps['2 spaces']!++;
    if (step === 4) steps['4 spaces']!++;
  }
  vote('Indentation', steps);
  if (language === 'JavaScript' || language === 'TypeScript') {
    const code = lines.filter((l) => /^\s*(const|let|var|import|return|export const)\b/.test(l) && !/[{([,]\s*$/.test(l));
    vote('Statement endings', { semicolons: code.filter((l) => /;\s*$/.test(l)).length, 'no semicolons': code.filter((l) => !/;\s*$/.test(l)).length });
    const text = lines.join('\n');
    vote('Quotes', { single: text.match(/'[^'\n]*'/g)?.length ?? 0, double: text.match(/"[^"\n]*"/g)?.length ?? 0 });
  }
  const stems = [...sample.keys()].map((p) => posix.basename(p).split('.')[0]!).filter((n) => /[-_]|[a-z][A-Z]/.test(n) || /^[A-Z]/.test(n));
  vote('File names', {
    'kebab-case': stems.filter((n) => n.includes('-')).length, snake_case: stems.filter((n) => n.includes('_')).length,
    PascalCase: stems.filter((n) => /^[A-Z][A-Za-z0-9]*$/.test(n)).length, camelCase: stems.filter((n) => /^[a-z]+[A-Z][A-Za-z0-9]*$/.test(n)).length,
  });
  const tools: [RegExp, string][] = [
    [/(^|\/)(eslint\.config\.\w+|\.eslintrc[^/]*)$/, 'ESLint'], [/(^|\/)(\.prettierrc[^/]*|prettier\.config\.\w+)$/, 'Prettier'], [/(^|\/)biome\.jsonc?$/, 'Biome'],
    [/(^|\/)ruff\.toml$/, 'Ruff'], [/(^|\/)\.golangci\.ya?ml$/, 'golangci-lint'], [/(^|\/)rustfmt\.toml$/, 'rustfmt'], [/(^|\/)\.rubocop\.yml$/, 'RuboCop'], [/(^|\/)\.editorconfig$/, 'EditorConfig'],
  ];
  const found = tools.filter(([re]) => paths.some((p) => re.test(p))).map(([, n]) => n);
  if (found.length) out.push(`Configured tools: ${found.join(', ')}`);
  const tests = paths.filter((p) => /(\.|_)(test|spec)\.\w+$|(^|\/)test_[^/]+\.py$|_test\.go$/.test(p)).length;
  out.push(tests ? `Tests: ${tests} test files` : 'Tests: no test files found');
  return out;
}
