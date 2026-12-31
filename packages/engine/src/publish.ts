import { EFFORT, type Effort, SEVERITIES, type Severity } from '@patch/core';
import { type GhReviewComment, GitHubError, type RepoApi } from '@patch/github';
import { clampToHunk } from './diff.ts';
import type { ChangedFile, Finding } from './validate.ts';

const LABEL: Record<Severity, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', info: 'Info' };

/**
 * Makes model text safe to post under the app's name: no mentions, no issue
 * references, no images, no links to places the model was talked into, no HTML.
 */
export function clean(text: string): string {
  return text.split(/(```[\s\S]*?```|`[^`\n]+`)/).map((part, i) => (i % 2 ? part : part
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\bhttps?:\/\/[^\s)>\]]+/g, (u) => `\`${u}\``)
    .replace(/</g, '&lt;')
    .replace(/@(?=[\w-])/g, '@\u200b')
    .replace(/#(?=\d)/g, '#\u200b'))).join('');
}

export function fence(code: string, lang = '') {
  const longest = Math.max(2, ...(code.match(/`+/g) ?? []).map((m) => m.length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}${lang}\n${code}\n${ticks}`;
}

export function commentBody(f: Finding, applies: boolean): string {
  const source = f.source === 'ai' ? '' : ` · ${{ semgrep: 'Semgrep', syntax: 'Parser', secrets: 'Secret scan', dependencies: 'OSV' }[f.source]}`;
  return [
    `**${LABEL[f.severity]}: ${clean(f.title)}**`,
    clean(f.description),
    ...(f.explanation && f.explanation !== f.description ? [clean(f.explanation)] : []),
    ...(f.suggestion === null ? [] : [applies ? fence(f.suggestion, 'suggestion') : `Suggested replacement for lines ${f.startLine}-${f.endLine}:\n\n${fence(f.suggestion)}`]),
    `<sub>Confidence ${Math.round(f.confidence * 100)}% · ${f.category}${source}</sub>`,
  ].join('\n\n');
}

export function inlineComment(f: Finding, file: ChangedFile): GhReviewComment | null {
  const at = clampToHunk(file.hunks, f.startLine, f.endLine);
  if (!at) return null;
  // GitHub applies a suggestion to the commented lines, so a cut range would corrupt the file.
  const applies = at.start === f.startLine && at.end === f.endLine;
  return { path: f.path, body: commentBody(f, applies), line: at.end, side: 'RIGHT', ...(at.start < at.end ? { start_line: at.start, start_side: 'RIGHT' as const } : {}) };
}

export const marker = (reviewId: string) => `<!-- patch-review:${reviewId} -->`;

export function summaryBody(p: {
  reviewId: string; effort: Effort; summary: string; fresh: Finding[]; repeated: number; notInline: Finding[]; notes: string[]; files: number;
  seconds: number; tokens: number | null; models: string[]; url: string;
}): string {
  const counts = SEVERITIES.flatMap((s) => {
    const n = p.fresh.filter((f) => f.severity === s).length;
    return n ? [`${n} ${LABEL[s].toLowerCase()}`] : [];
  });
  const headline = p.fresh.length ? `**Patch found ${p.fresh.length} ${p.fresh.length === 1 ? 'issue' : 'issues'}** (${counts.join(', ')})` : p.repeated ? '**No new issues**' : '**No issues found**';
  return [
    headline,
    clean(p.summary),
    ...(p.repeated ? [`${p.repeated} earlier ${p.repeated === 1 ? 'finding still applies' : 'findings still apply'}. See the existing comments.`] : []),
    ...(p.notInline.length ? [`Not commented inline:\n${p.notInline.map((f) => `- **${LABEL[f.severity]}** \`${f.path.replaceAll('`', '')}:${f.startLine}\` ${clean(f.title)}`).join('\n')}`] : []),
    ...(p.notes.length ? [`<details><summary>Notes</summary>\n\n${p.notes.map((n) => `- ${clean(n)}`).join('\n')}\n</details>`] : []),
    `<sub>${EFFORT[p.effort].label} review · ${p.files} ${p.files === 1 ? 'file' : 'files'} · ${p.seconds}s${p.tokens === null ? '' : ` · ${p.tokens.toLocaleString('en-US')} tokens`}${p.models.length ? ` · ${clean(p.models.join(', '))}` : ''} · [Open in Patch](${p.url})</sub>`,
    marker(p.reviewId),
  ].filter(Boolean).join('\n\n');
}

/** Posts one review. Safe to call again after a crash: an existing review with the same marker is reused. */
export async function publish(api: RepoApi, p: { number: number; reviewId: string; sha: string; body: string; comments: { finding: Finding; comment: GhReviewComment }[] }) {
  const existing = (await api.reviews(p.number)).find((r) => r.body?.includes(marker(p.reviewId)));
  if (existing) return { id: existing.id, url: existing.html_url, posted: p.comments.map((c) => c.finding) };
  try {
    const r = await api.createReview(p.number, { commit_id: p.sha, body: p.body, comments: p.comments.map((c) => c.comment) });
    return { id: r.id, url: r.html_url, posted: p.comments.map((c) => c.finding) };
  } catch (e) {
    if (!(e instanceof GitHubError && e.status === 422) || !p.comments.length) throw e;
  }
  // GitHub refuses a whole review over one bad position. Post the summary, then each comment on its own.
  const r = await api.createReview(p.number, { commit_id: p.sha, body: p.body, comments: [] });
  const posted: Finding[] = [];
  for (const c of p.comments) {
    try {
      await api.createComment(p.number, { ...c.comment, commit_id: p.sha });
      posted.push(c.finding);
    } catch (e) {
      if (!(e instanceof GitHubError && e.status === 422)) throw e;
    }
  }
  return { id: r.id, url: r.html_url, posted };
}
