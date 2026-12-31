import { type Category, findSecrets, safeError, type Severity } from '@patch/core';
import { z } from 'zod';
import { touches } from './diff.ts';
import { lowestVersion, parseManifest } from './manifests.ts';
import { analyze } from './parse.ts';
import { pooled } from './indexer.ts';
import type { Services } from './services.ts';
import type { ChangedFile, Draft } from './validate.ts';

const lineAt = (content: string, n: number) => content.split('\n')[n - 1] ?? '';

/** A parse error counts only when this change introduced it, which also guards against gaps in a grammar. */
export async function syntaxFindings(files: ChangedFile[]): Promise<Draft[]> {
  const out: Draft[] = [];
  for (const f of files) {
    if (!f.analysis.language?.strict || !f.analysis.errorLines.length) continue;
    if (f.base !== null && (await analyze(f.path, f.base)).errorLines.length) continue;
    const line = f.analysis.errorLines.find((n) => touches(f.added, n, n, 1));
    if (!line) continue;
    out.push({
      source: 'syntax', reviewer: null, title: `${f.analysis.language.name} file does not parse`, category: 'syntax', severity: 'high',
      // A new file has no earlier version to compare with, so an unusual but valid construct is possible.
      confidence: f.base === null ? 0.7 : 0.9,
      description: `The parser reports a syntax error at line ${line}.`, explanation: f.base === null ? 'The file could not be parsed completely.' : 'The previous version of this file parsed without errors, so this change introduced the problem.',
      path: f.path, startLine: line, endLine: line, evidence: lineAt(f.content, line) || lineAt(f.content, line - 1), suggestion: null,
    });
  }
  return out;
}

/** Runs on the original text, because everything downstream only sees the redacted version. */
export function secretFindings(files: ChangedFile[]): Draft[] {
  return files.flatMap((f) => findSecrets(f.raw).filter((m) => f.added.has(m.line)).map((m): Draft => ({
    source: 'secrets', reviewer: null, title: `${m.kind} committed to the repository`, category: 'security', severity: 'critical', confidence: 0.95,
    description: `Line ${m.line} contains what looks like a ${m.kind.toLowerCase()}.`,
    explanation: 'Anyone who can read the repository can use this credential, and it stays in the Git history after the line is removed. Revoke it first, then load the replacement from the environment or a secret store.',
    path: f.path, startLine: m.line, endLine: m.line, evidence: lineAt(f.content, m.line), suggestion: null,
  })));
}

const Osv = z.object({
  id: z.string(), summary: z.string().optional(), aliases: z.array(z.string()).optional(),
  database_specific: z.object({ severity: z.string().optional() }).loose().optional(),
  affected: z.array(z.object({ package: z.object({ name: z.string() }).loose().optional(), ranges: z.array(z.object({ events: z.array(z.record(z.string(), z.string())) }).loose()).optional() }).loose()).optional(),
});
const OSV_SEVERITY: Record<string, Severity> = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' };

/** Looks up added and changed dependencies in the OSV advisory database. Sends package names and versions, nothing else. */
export async function dependencyFindings(s: Services, files: ChangedFile[], signal: AbortSignal): Promise<{ drafts: Draft[]; note: string | null }> {
  const deps = files.flatMap((f) => {
    const before = new Set(f.base === null ? [] : parseManifest(f.path, f.base).map((d) => `${d.name}@${d.version}`));
    return parseManifest(f.path, f.content).filter((d) => !before.has(`${d.name}@${d.version}`)).map((d) => ({ ...d, file: f }));
  }).flatMap((d) => {
    const v = lowestVersion(d.version);
    return v ? [{ ...d, ...{ low: v.version, exact: v.exact } }] : [];
  }).slice(0, 100);
  if (!deps.length) return { drafts: [], note: null };
  const post = async (path: string, body?: object) => {
    const res = await fetch(s.env.OSV_URL + path, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]) });
    if (!res.ok) throw new Error(`OSV returned ${res.status}`);
    return res.json();
  };
  try {
    const { results } = (await post('/v1/querybatch', { queries: deps.map((d) => ({ package: { name: d.name, ecosystem: d.ecosystem }, version: d.low })) })) as { results: { vulns?: { id: string }[] }[] };
    const drafts = await pooled(deps.map((d, i) => ({ d, ids: (results[i]?.vulns ?? []).map((v) => v.id) })).filter((x) => x.ids.length), 5, async ({ d, ids }): Promise<Draft> => {
      const vulns = await Promise.all(ids.slice(0, 10).map(async (id) => Osv.parse(await post(`/v1/vulns/${encodeURIComponent(id)}`))));
      const rank = ['critical', 'high', 'medium', 'low'] as const;
      const severity = rank.find((r) => vulns.some((v) => OSV_SEVERITY[v.database_specific?.severity?.toUpperCase() ?? ''] === r)) ?? 'medium';
      const fixed = [...new Set(vulns.flatMap((v) => v.affected?.filter((a) => a.package?.name === d.name).flatMap((a) => a.ranges?.flatMap((r) => r.events.flatMap((e) => e.fixed ?? [])) ?? []) ?? []))];
      return {
        source: 'dependencies', reviewer: null, category: 'dependency', severity, confidence: d.exact ? 0.95 : 0.75,
        title: `${d.name} ${d.low} has ${ids.length === 1 ? 'a known vulnerability' : `${ids.length} known vulnerabilities`}`,
        description: vulns.slice(0, 5).map((v) => `${v.aliases?.find((a) => a.startsWith('CVE-')) ?? v.id}: ${v.summary ?? 'no summary published'}`).join('\n'),
        explanation: `${d.exact ? 'The manifest pins' : `The range ${d.version} allows`} version ${d.low}, which the OSV database lists as affected.${fixed.length ? ` Fixed in: ${fixed.slice(0, 5).join(', ')}.` : ''}${d.exact ? '' : ' Check your lockfile: a newer version may already be installed.'}`,
        path: d.manifest, startLine: d.line, endLine: d.line, evidence: lineAt(d.file.content, d.line), suggestion: null,
      };
    });
    return { drafts, note: null };
  } catch (e) {
    if (signal.aborted) throw e;
    s.log.warn({ err: safeError(e) }, 'dependency lookup failed');
    return { drafts: [], note: 'Dependency advisories were not checked: the OSV database could not be reached.' };
  }
}

const ScanResult = z.object({
  results: z.array(z.object({
    rule: z.string(), path: z.string(), startLine: z.number().int(), endLine: z.number().int(), message: z.string(),
    severity: z.enum(['critical', 'high', 'medium', 'low', 'info']), category: z.string(), cwe: z.string().nullable(),
  })),
});

/** Semgrep runs in the analyzer container, which has no route to the internet or the database. */
export async function semgrepFindings(s: Services, files: { path: string; content: string }[], signal: AbortSignal): Promise<{ results: z.infer<typeof ScanResult>['results']; note: string | null }> {
  if (!s.env.ANALYZER_URL) return { results: [], note: 'Semgrep was not run: no analyzer is configured.' };
  try {
    const res = await fetch(`${s.env.ANALYZER_URL}/scan`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.env.ANALYZER_TOKEN ?? ''}` },
      body: JSON.stringify({ files }), signal: AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
    });
    if (!res.ok) throw new Error(`analyzer returned ${res.status}`);
    return { results: ScanResult.parse(await res.json()).results, note: null };
  } catch (e) {
    if (signal.aborted) throw e;
    s.log.warn({ err: safeError(e) }, 'semgrep scan failed');
    return { results: [], note: 'Semgrep was not run: the analyzer did not respond.' };
  }
}

export function semgrepDrafts(results: z.infer<typeof ScanResult>['results'], files: Map<string, ChangedFile>): Draft[] {
  return results.flatMap((r): Draft[] => {
    const f = files.get(r.path);
    if (!f || !touches(f.added, r.startLine, r.endLine)) return [];
    const [title, ...rest] = r.message.split('\n');
    return [{
      source: 'semgrep', reviewer: null, title: title!, category: r.category as Category, severity: r.severity, confidence: 0.8,
      description: rest.join('\n').trim() || title!, explanation: `Matched by the static analysis rule ${r.rule}${r.cwe ? ` (${r.cwe})` : ''}.`,
      path: r.path, startLine: r.startLine, endLine: r.endLine, evidence: lineAt(f.content, r.startLine), suggestion: null,
    }];
  });
}
