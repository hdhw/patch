export interface Line { kind: 'same' | 'add' | 'del'; old: number | null; new: number | null; text: string }
export interface Hunk { header: string; lines: Line[] }

/** Reads the unified format GitHub returns for one file. */
export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let o = 0, n = 0;
  for (const raw of patch.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (h) {
      o = Number(h[1]); n = Number(h[2]);
      hunks.push({ header: h[3]!.trim(), lines: [] });
      continue;
    }
    const lines = hunks.at(-1)?.lines, text = raw.slice(1);
    if (!lines || raw.startsWith('\\')) continue;
    if (raw[0] === '+') lines.push({ kind: 'add', old: null, new: n++, text });
    else if (raw[0] === '-') lines.push({ kind: 'del', old: o++, new: null, text });
    else if (raw[0] === ' ') lines.push({ kind: 'same', old: o++, new: n++, text });
  }
  return hunks;
}
/** Pairs removed lines with the added lines that replace them, for two columns. */
export function pair(lines: Line[]): [Line | null, Line | null][] {
  const rows: [Line | null, Line | null][] = [];
  for (let i = 0; i < lines.length;) {
    if (lines[i]!.kind === 'same') { rows.push([lines[i]!, lines[i]!]); i++; continue; }
    const del: Line[] = [], add: Line[] = [];
    while (lines[i]?.kind === 'del') del.push(lines[i++]!);
    while (lines[i]?.kind === 'add') add.push(lines[i++]!);
    for (let k = 0; k < Math.max(del.length, add.length); k++) rows.push([del[k] ?? null, add[k] ?? null]);
  }
  return rows;
}
/** The change between two short blocks: shared lines at the ends stay, the middle is replaced. */
export function blockDiff(before: string, after: string, start: number): Line[] {
  const a = before.split('\n'), b = after === '' ? [] : after.split('\n');
  let head = 0, tail = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
  const at = (n: number) => start + n;
  return [
    ...a.slice(0, head).map((text, i): Line => ({ kind: 'same', old: at(i), new: at(i), text })),
    ...a.slice(head, a.length - tail).map((text, i): Line => ({ kind: 'del', old: at(head + i), new: null, text })),
    ...b.slice(head, b.length - tail).map((text, i): Line => ({ kind: 'add', old: null, new: at(head + i), text })),
    ...a.slice(a.length - tail).map((text, i): Line => ({ kind: 'same', old: at(a.length - tail + i), new: at(b.length - tail + i), text })),
  ];
}
