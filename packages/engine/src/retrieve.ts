import { NoModelError } from '@patch/ai';
import { type EffortConfig, safeError } from '@patch/core';
import { and, chunks, eq, fileEdges, inArray, repoFiles, sql, symbols } from '@patch/db';
import { posix } from 'node:path';
import { analyze, type Analysis } from './parse.ts';
import { importResolver } from './resolve.ts';
import type { Services } from './services.ts';

/** For budgeting only. Displayed counts always come from the provider. */
export const approxTokens = (text: string) => Math.ceil(text.length / 3.4);

export const identifiers = (text: string) => new Set(text.match(/[A-Za-z_$][\w$]{2,}/g) ?? []);

export interface Related { path: string; reason: string }

/** Files that explain a change, most relevant first. */
export async function relatedFiles(s: Services, p: {
  orgId: string; repoId: string; reviewId: string; changed: Map<string, Analysis>; diffText: string; title: string; cfg: EffortConfig['related'];
}): Promise<Related[]> {
  const out = new Map<string, string>();
  const add = (path: string, reason: string) => {
    if (!p.changed.has(path) && !out.has(path)) out.set(path, reason);
  };
  const paths = (await s.db.select({ path: repoFiles.path }).from(repoFiles).where(eq(repoFiles.repoId, p.repoId))).map((r) => r.path);
  if (!paths.length) return [];
  // A Go import names a directory, so it stands for the files in it.
  const expand = (target: string) => (posix.extname(target) ? [target] : paths.filter((x) => posix.dirname(x) === target && !x.endsWith('_test.go')).slice(0, 5));

  if (p.cfg.imports) {
    // Resolved from the head version, since the pull request may add imports or files.
    const resolve = importResolver([...paths, ...p.changed.keys()]);
    for (const [path, a] of p.changed) for (const spec of a.imports) for (const t of expand((a.language && resolve(path, spec, a.language)) ?? '')) add(t, `imported by ${path}`);
  }
  if (p.cfg.importers) {
    const targets = [...new Set([...p.changed.keys()].flatMap((x) => [x, posix.dirname(x)]))];
    const rows = await s.db.select({ from: repoFiles.path, to: fileEdges.toPath }).from(fileEdges).innerJoin(repoFiles, eq(fileEdges.fileId, repoFiles.id)).where(and(eq(fileEdges.repoId, p.repoId), inArray(fileEdges.toPath, targets))).limit(200);
    for (const r of rows) add(r.from, `imports ${r.to}`);

    const names = [...identifiers(p.diffText)].slice(0, 400);
    const defs = names.length ? await s.db.select({ path: repoFiles.path, name: symbols.name }).from(symbols).innerJoin(repoFiles, eq(symbols.fileId, repoFiles.id)).where(and(eq(symbols.repoId, p.repoId), inArray(symbols.name, names))).limit(500) : [];
    // A name defined in many places says little about this change.
    const homes = Map.groupBy(defs, (d) => d.name);
    for (const [name, list] of homes) if (new Set(list.map((d) => d.path)).size <= 2) for (const d of list) add(d.path, `defines ${name}`);
  }
  if (p.cfg.semantic) for (const hit of await semanticSearch(s, p, `${p.title}\n${p.diffText}`.slice(0, 6000), 12)) add(hit.path, 'similar code');
  if (p.cfg.hops > 1 && out.size) {
    const rows = await s.db.select({ from: repoFiles.path, to: fileEdges.toPath }).from(fileEdges).innerJoin(repoFiles, eq(fileEdges.fileId, repoFiles.id)).where(and(eq(fileEdges.repoId, p.repoId), inArray(repoFiles.path, [...out.keys()]), sql`${fileEdges.toPath} is not null`)).limit(300);
    for (const r of rows) for (const t of expand(r.to!)) add(t, `imported by ${r.from}`);
  }
  return [...out].slice(0, p.cfg.maxFiles).map(([path, reason]) => ({ path, reason }));
}

/** Whole file when short. Otherwise an outline with the bodies of the symbols the change mentions. */
export async function excerpt(path: string, content: string, names: Set<string>, maxTokens: number): Promise<string> {
  const lines = content.split('\n');
  const number = (from: number, to: number) => lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(5)}   | ${l}`).join('\n');
  if (lines.length <= 250 && approxTokens(content) <= maxTokens) return number(1, lines.length);
  const { symbols: all } = await analyze(path, content);
  const show = new Set<number>();
  for (let i = 1; i <= Math.min(15, lines.length); i++) show.add(i);
  for (const x of all) {
    show.add(x.startLine);
    if (names.has(x.name)) for (let i = x.startLine; i <= Math.min(x.endLine, x.startLine + 120); i++) show.add(i);
  }
  let out = '', last = 0;
  for (const n of [...show].sort((a, b) => a - b)) {
    const next = `${n > last + 1 && last ? '      ...\n' : ''}${number(n, n)}\n`;
    if (approxTokens(out + next) > maxTokens) return `${out}      ... (shortened)`;
    out += next;
    last = n;
  }
  return out;
}

export interface Hit { path: string; startLine: number; endLine: number; symbol: string | null; content: string; via: 'symbol' | 'text' | 'semantic' }
const columns = { path: repoFiles.path, startLine: chunks.startLine, endLine: chunks.endLine, symbol: chunks.symbol, content: chunks.content };

export async function semanticSearch(s: Services, p: { orgId: string; repoId: string; reviewId?: string }, query: string, limit: number): Promise<Hit[]> {
  try {
    const { vectors, model } = await s.ai.embed({ orgId: p.orgId, repoId: p.repoId, reviewId: p.reviewId, label: 'search' }, [query]);
    // The model filter also guarantees equal dimensions. The CASE keeps Postgres from comparing any other row.
    const distance = sql`case when ${chunks.embeddingModel} = ${model} then ${chunks.embedding} <=> ${JSON.stringify(vectors[0])}::vector end`;
    const rows = await s.db.select(columns).from(chunks).innerJoin(repoFiles, eq(chunks.fileId, repoFiles.id)).where(and(eq(chunks.repoId, p.repoId), eq(chunks.embeddingModel, model))).orderBy(distance).limit(limit);
    return rows.map((r) => ({ ...r, via: 'semantic' as const }));
  } catch (e) {
    if (!(e instanceof NoModelError)) s.log.warn({ err: safeError(e) }, 'semantic search unavailable');
    return [];
  }
}

/** Symbol names first, then meaning, then plain text. */
export async function searchCode(s: Services, p: { orgId: string; repoId: string }, query: string, limit = 12): Promise<Hit[]> {
  const words = [...identifiers(query)].filter((w) => !STOP.has(w.toLowerCase())).slice(0, 12);
  if (!words.length) return [];
  const bySymbol = s.db.select(columns).from(symbols).innerJoin(repoFiles, eq(symbols.fileId, repoFiles.id))
    .innerJoin(chunks, and(eq(chunks.fileId, symbols.fileId), sql`${symbols.startLine} between ${chunks.startLine} and ${chunks.endLine}`))
    .where(and(eq(symbols.repoId, p.repoId), inArray(sql`lower(${symbols.name})`, words.map((w) => w.toLowerCase())))).limit(limit);
  const tsq = sql`to_tsquery('simple', ${words.map((w) => `'${w.replace(/['\\]/g, '')}':*`).join(' | ')})`;
  const byText = s.db.select(columns).from(chunks).innerJoin(repoFiles, eq(chunks.fileId, repoFiles.id))
    .where(and(eq(chunks.repoId, p.repoId), sql`${chunks.search} @@ ${tsq}`)).orderBy(sql`ts_rank_cd(${chunks.search}, ${tsq}, 1) desc`).limit(limit);
  const [a, b, c] = await Promise.all([bySymbol, semanticSearch(s, p, query, limit), byText]);
  const seen = new Set<string>(), out: Hit[] = [];
  for (const h of [...a.map((r) => ({ ...r, via: 'symbol' as const })), ...interleave(b, c.map((r) => ({ ...r, via: 'text' as const })))]) {
    const key = `${h.path}:${h.startLine}`;
    if (!seen.has(key)) out.push(h);
    seen.add(key);
  }
  return out.slice(0, limit);
}

function interleave<T>(a: T[], b: T[]) {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) out.push(...a.slice(i, i + 1), ...b.slice(i, i + 1));
  return out;
}
const STOP = new Set('the and for with this that what where when how does why which who are was were has have can could should would from into about there their they you your our its not but all any use used uses using work works code file files function class method explain show find tell please'.split(' '));
