import { type EffectiveSettings, type ModelFinding, REDACTED, type Reviewer, severityRank, sha256 } from '@patch/core';
import { addedLines, clampToHunk, type Hunk, touches } from './diff.ts';
import { type Analysis, analyze } from './parse.ts';

export interface ChangedFile {
  path: string;
  status: string;
  /** Head version as committed. Used only to find secrets. */
  raw: string;
  /** Head version with credentials removed. Everything else reads this. */
  content: string;
  /** Previous version, redacted. Null for a new file. */
  base: string | null;
  hunks: Hunk[];
  added: Set<number>;
  analysis: Analysis;
}
export type Draft = Omit<ModelFinding, 'category'> & { category: ModelFinding['category']; source: 'ai' | 'semgrep' | 'syntax' | 'secrets' | 'dependencies'; reviewer: Reviewer | null };
export interface Finding extends Draft { original: string; fingerprint: string; agreed: number; verification: string | null }
export type Dropped = { title: string; path: string; reason: string };

export async function changedFile(p: { path: string; status: string; raw: string; content: string; base: string | null; hunks: Hunk[] }): Promise<ChangedFile> {
  return { ...p, added: addedLines(p.hunks), analysis: await analyze(p.path, p.content) };
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Models sometimes copy the line-number gutter along with the code. */
const stripGutter = (s: string) => s.split('\n').map((l) => l.replace(/^\s*\d*\s*[+-]?\s*\| ?/, '')).join('\n');
const stripFence = (s: string) => /^\s*```[^\n]*\n([\s\S]*?)\n?```\s*$/.exec(s)?.[1] ?? s;

/** Where the quoted code occurs, closest to the claimed line. */
export function locate(content: string, evidence: string, near: number): { start: number; end: number } | null {
  const lines = content.split('\n').map(squash);
  for (const candidate of [evidence, stripGutter(evidence)]) {
    const want = candidate.split('\n').map(squash).filter(Boolean);
    // A lone brace or keyword appears everywhere and proves nothing.
    if (want.join('').replace(/[^\p{L}\p{N}]/gu, '').length < 3) continue;
    let best: { start: number; end: number } | null = null;
    for (let i = 0; i < lines.length; i++) {
      let at = i, k = 0;
      for (; k < want.length && at < lines.length; at++) {
        if (!lines[at] && k) continue;
        const whole = k > 0 && k < want.length - 1;
        if (whole ? lines[at] !== want[k] : !lines[at]!.includes(want[k]!)) break;
        k++;
      }
      if (k === want.length && (!best || Math.abs(i + 1 - near) < Math.abs(best.start - near))) best = { start: i + 1, end: at };
    }
    if (best) return best;
  }
  return null;
}

export const sliceLines = (content: string, start: number, end: number) => content.split('\n').slice(start - 1, end).join('\n');
export function replaceLines(content: string, start: number, end: number, replacement: string) {
  const lines = content.split('\n');
  lines.splice(start - 1, end - start + 1, ...(replacement === '' ? [] : replacement.split('\n')));
  return lines.join('\n');
}

/** Checks one claim against the source. Anything that cannot be tied to the changed code is refused with a reason. */
export async function validate(d: Draft, files: Map<string, ChangedFile>): Promise<{ ok: true; finding: Finding } | { ok: false; reason: string }> {
  const path = files.has(d.path) ? d.path : d.path.replace(/^(?:\.\/|\/|[ab]\/)/, '');
  const f = files.get(path);
  if (!f) return { ok: false, reason: 'names a file that is not part of the change' };
  const at = locate(f.content, d.evidence, d.startLine);
  if (!at) return { ok: false, reason: 'quotes code that is not in the file' };

  const total = f.content.split('\n').length;
  let start = Math.min(d.startLine, d.endLine), end = Math.min(Math.max(d.startLine, d.endLine), total);
  // The quote is verifiable and the numbers are not, so the quote decides when they disagree.
  const moved = start > at.end || end < at.start || end - start > 60;
  if (moved) ({ start, end } = at);
  const inHunk = clampToHunk(f.hunks, start, end);
  if (!inHunk) return { ok: false, reason: 'is about code outside the change' };
  if (!touches(f.added, start, end, 3) && f.hunks.some((h) => h.lines.some((l) => l.type === '+'))) return { ok: false, reason: 'is about code this change did not touch' };

  const original = sliceLines(f.content, start, end);
  let suggestion = d.suggestion === null || moved ? null : stripFence(d.suggestion).replace(/\n$/, '');
  if (suggestion !== null) {
    if (suggestion.split('\n').every((l) => !l.trim() || /^\s*\d+\s*[+ ]?\s*\| /.test(l)) && suggestion.trim()) suggestion = stripGutter(suggestion);
    if (squash(suggestion) === squash(original) || suggestion.includes(REDACTED) || original.includes(REDACTED)) suggestion = null;
    else if (f.analysis.language?.strict) {
      const after = await analyze(path, replaceLines(f.content, start, end, suggestion));
      if (after.errorLines.length > f.analysis.errorLines.length) suggestion = null;
    }
  }
  return { ok: true, finding: { ...d, path, startLine: start, endLine: end, original, suggestion, agreed: 1, verification: null, fingerprint: sha256(`${path}\n${d.category}\n${squash(sliceLines(f.content, at.start, at.end))}`).slice(0, 32) } };
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9_]{3,}/g) ?? []);
function similarity(a: string, b: string) {
  const x = words(a), y = words(b);
  const shared = [...x].filter((w) => y.has(w)).length;
  return shared / (x.size + y.size - shared || 1);
}
/** Whether an earlier review of the pull request already reported this. A model may word or classify it differently each time. */
export const sameIssue = (a: { path: string; evidence: string; fingerprint: string; category: string; title: string; description: string }, b: Finding) =>
  a.path === b.path && (a.fingerprint === b.fingerprint || (squash(a.evidence) === squash(b.evidence) && (a.category === b.category || similarity(`${a.title} ${a.description}`, `${b.title} ${b.description}`) >= 0.2)));

const better = (a: Finding, b: Finding) => (a.source !== 'ai' ? 0 : 1) - (b.source !== 'ai' ? 0 : 1) || severityRank(a.severity) - severityRank(b.severity) || b.confidence - a.confidence;

export function merge(kept: Finding, other: Finding): Finding {
  return { ...kept, agreed: kept.agreed + other.agreed, suggestion: kept.suggestion ?? (other.startLine === kept.startLine && other.endLine === kept.endLine ? other.suggestion : null) };
}

/** Collapses reports of the same problem. The most severe, best supported version survives. */
export function dedupe(findings: Finding[]): Finding[] {
  const out: Finding[] = [];
  for (const f of [...findings].sort(better)) {
    const i = out.findIndex((o) => o.path === f.path && (o.fingerprint === f.fingerprint
      || (o.startLine <= f.endLine + 2 && f.startLine <= o.endLine + 2 && similarity(`${o.title} ${o.description}`, `${f.title} ${f.description}`) >= (o.category === f.category ? 0.2 : 0.4))));
    if (i < 0) out.push(f);
    else out[i] = merge(out[i]!, f);
  }
  return out;
}

export function applyThresholds(findings: Finding[], s: EffectiveSettings, minConfidence: number) {
  const kept: Finding[] = [], dropped: Dropped[] = [];
  for (const f of findings) {
    const reason = f.confidence < minConfidence ? 'is below the confidence threshold' : severityRank(f.severity) > severityRank(s.minSeverity) ? 'is below the severity threshold' : null;
    if (reason) dropped.push({ title: f.title, path: f.path, reason });
    else kept.push(f);
  }
  return { kept: kept.sort((a, b) => severityRank(a.severity) - severityRank(b.severity) || b.confidence - a.confidence), dropped };
}
