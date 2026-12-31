export interface Hunk { newStart: number; newEnd: number; lines: { type: ' ' | '+' | '-'; text: string; newLine: number | null; oldLine: number | null }[] }

export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let h: Hunk | undefined, oldLine = 0, newLine = 0;
  for (const raw of patch.split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(raw);
    if (m) {
      oldLine = Number(m[1]);
      const count = Number(m[3] ?? 1);
      // A hunk that only deletes names the line before it; count from the line after.
      newLine = Number(m[2]) + (count ? 0 : 1);
      h = { newStart: newLine, newEnd: newLine + count - 1, lines: [] };
      hunks.push(h);
      continue;
    }
    const type = raw[0];
    // "\ No newline at end of file" is not a line of the file.
    if (!h || (type !== ' ' && type !== '+' && type !== '-')) continue;
    h.lines.push({ type, text: raw.slice(1), newLine: type === '-' ? null : newLine, oldLine: type === '+' ? null : oldLine });
    if (type !== '-') newLine++;
    if (type !== '+') oldLine++;
  }
  return hunks;
}

/** The previous version of a file, rebuilt from the new one. Saves a request, and matches the diff even when the base branch has moved on. */
export function reversePatch(content: string, hunks: Hunk[]): string {
  const lines = content.split('\n');
  for (const h of [...hunks].reverse()) lines.splice(h.newStart - 1, h.newEnd - h.newStart + 1, ...h.lines.filter((l) => l.type !== '+').map((l) => l.text));
  return lines.join('\n');
}

/** Replaces the text of every diff line with the same line of the redacted versions. */
export function redactHunks(hunks: Hunk[], content: string, base: string | null): Hunk[] {
  const now = content.split('\n'), before = base?.split('\n') ?? [];
  return hunks.map((h) => ({ ...h, lines: h.lines.map((l) => ({ ...l, text: (l.type === '-' ? before[l.oldLine! - 1] : now[l.newLine! - 1]) ?? '' })) }));
}

export const addedLines = (hunks: Hunk[]) => new Set(hunks.flatMap((h) => h.lines.flatMap((l) => (l.type === '+' ? l.newLine! : []))));

/** The hunk a line range falls in, with the range cut to it. GitHub rejects comments that leave their hunk. */
export function clampToHunk(hunks: Hunk[], start: number, end: number) {
  const h = hunks.find((x) => x.newStart <= end && x.newEnd >= start && x.newEnd >= x.newStart);
  return h && { start: Math.max(start, h.newStart), end: Math.min(end, h.newEnd) };
}

export const touches = (lines: Set<number>, start: number, end: number, margin = 0) => {
  for (let i = start - margin; i <= end + margin; i++) if (lines.has(i)) return true;
  return false;
};

/** Head version with line numbers, `+` on added lines and removed lines shown where they were. */
export function renderFile(content: string, hunks: Hunk[], window: number | null): string {
  const lines = content.split('\n');
  const added = addedLines(hunks);
  const removed = new Map<number, string[]>();
  for (const h of hunks) {
    let at = h.newStart;
    for (const l of h.lines) {
      if (l.type === '-') removed.set(at, [...(removed.get(at) ?? []), l.text]);
      else at = l.newLine! + 1;
    }
  }
  const visible = (n: number) => window === null || hunks.some((h) => n >= h.newStart - window && n <= h.newEnd + window);
  const out: string[] = [];
  let gap = false;
  for (let n = 1; n <= lines.length + 1; n++) {
    if (!visible(n)) {
      if (!gap) out.push('      ...');
      gap = true;
      continue;
    }
    gap = false;
    for (const r of removed.get(n) ?? []) out.push(`      - | ${r}`);
    if (n <= lines.length) out.push(`${String(n).padStart(5)} ${added.has(n) ? '+' : ' '} | ${lines[n - 1]}`);
  }
  return out.join('\n');
}
