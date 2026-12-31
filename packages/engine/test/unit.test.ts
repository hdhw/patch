import { mergeSettings, RepoSettings } from '@patch/core';
import { describe, expect, it } from 'vitest';
import { addedLines, clampToHunk, parsePatch, renderFile, reversePatch } from '../src/diff.ts';
import { applyEdit } from '../src/fixes.ts';
import { conventions } from '../src/indexer.ts';
import { lowestVersion, parseManifest } from '../src/manifests.ts';
import { analyze, chunkFile } from '../src/parse.ts';
import { clean, commentBody, fence } from '../src/publish.ts';
import { importResolver } from '../src/resolve.ts';
import { languageOf } from '../src/languages.ts';
import { applyThresholds, changedFile, dedupe, type Draft, type Finding, locate, validate } from '../src/validate.ts';

describe('diff', () => {
  const head = 'a\nB\nc\nd\ne\nf\ng\nh';
  const patch = '@@ -1,4 +1,4 @@\n a\n-b\n+B\n c\n d\n@@ -6,3 +6,2 @@\n f\n-x\n g\n\\ No newline at end of file';
  it('numbers both sides', () => {
    const hunks = parsePatch(patch);
    expect([...addedLines(hunks)]).toEqual([2]);
    expect(hunks[1]).toMatchObject({ newStart: 6, newEnd: 7 });
    expect(reversePatch(head, hunks)).toBe('a\nb\nc\nd\ne\nf\nx\ng\nh');
  });
  it('places a pure deletion after the line GitHub names', () => {
    const hunks = parsePatch('@@ -2,1 +1,0 @@\n-gone');
    expect(reversePatch('one\ntwo', hunks)).toBe('one\ngone\ntwo');
    expect(renderFile('one\ntwo', hunks, null).split('\n').map((l) => l.trim())).toEqual(['1   | one', '- | gone', '2   | two']);
    expect(clampToHunk(hunks, 1, 2)).toBeUndefined();
  });
  it('keeps a comment inside one hunk', () => expect(clampToHunk(parsePatch(patch), 3, 7)).toEqual({ start: 3, end: 4 }));
  it('hides distant lines', () => {
    const long = Array.from({ length: 200 }, (_, i) => `l${i + 1}`).join('\n');
    const out = renderFile(long, parsePatch('@@ -100,1 +100,1 @@\n-x\n+l100'), 2);
    expect(out).toContain('100 + | l100');
    expect(out.split('\n')).toHaveLength(8);
  });
});

describe('parsing', () => {
  it.each([
    ['a.ts', "import x from './x';\nexport class A { run() {} }\nexport const f = () => 1;\ninterface I {}", ['A', 'A.run', 'f', 'I'], ['./x']],
    ['a.py', 'from .m import n\nclass A:\n    def run(self): pass\ndef f(): pass', ['A', 'A.run', 'f'], ['.m']],
    ['a.go', 'package a\nimport "acme.io/x/y"\ntype T struct{}\nfunc (t *T) Run() {}\nfunc F() {}', ['T', 'Run', 'F'], ['acme.io/x/y']],
    ['a.rs', 'mod m;\nuse crate::a::b;\nstruct S;\nimpl S { fn run(&self) {} }', ['S', 'S.run'], ['mod m', 'crate::a::b']],
    ['a.c', '#include "x.h"\nint f(int a) { return a; }', ['f'], ['x.h']],
    ['A.java', 'import a.B;\nclass A { void run() {} }', ['A', 'A.run'], ['a.B']],
    ['a.rb', "require_relative 'm'\nclass A\n  def run; end\nend", ['A', 'A.run'], ["require_relative 'm"]],
  ])('%s', async (path, src, names, imports) => {
    const a = await analyze(path, src);
    expect(a.symbols.map((s) => (s.parent ? `${s.parent}.${s.name}` : s.name))).toEqual(names);
    expect(a.imports).toEqual(imports);
    expect(a.errorLines).toEqual([]);
  });
  it('finds the line of a syntax error', async () => expect((await analyze('a.ts', 'const a = 1;\nfunction f( {\n  return 1;\n')).errorLines.length).toBeGreaterThan(0));
  it('covers every line exactly once when chunking', async () => {
    const src = Array.from({ length: 30 }, (_, i) => `function f${i}() {\n${'  x();\n'.repeat(i)}}`).join('\n');
    const chunks = chunkFile(src, (await analyze('a.js', src)).symbols);
    expect(chunks[0]!.startLine).toBe(1);
    for (let i = 1; i < chunks.length; i++) expect(chunks[i]!.startLine).toBe(chunks[i - 1]!.endLine + 1);
    expect(chunks.map((c) => c.content).join('\n')).toBe(src);
  });
});

it('resolves imports, and stays silent when unsure', () => {
  const r = importResolver(['src/a.ts', 'src/b/index.ts', 'src/lib/util.ts', 'app/models/user.py', 'pkg/auth/token.go', 'one/dup.h', 'two/dup.h', 'src/m/mod.rs', 'src/m/x.rs']);
  const at = (from: string, spec: string) => r(from, spec, languageOf(from)!);
  expect(at('src/main.ts', './a.js')).toBe('src/a.ts');
  expect(at('src/main.ts', './b')).toBe('src/b/index.ts');
  expect(at('src/deep/x.ts', '@/lib/util')).toBe('src/lib/util.ts');
  expect(at('src/main.ts', 'react')).toBeNull();
  expect(at('app/views/v.py', '..models.user')).toBe('app/models/user.py');
  expect(at('cmd/main.go', 'github.com/acme/app/pkg/auth')).toBe('pkg/auth');
  expect(at('main.c', 'dup.h')).toBeNull();
  expect(at('src/main.rs', 'crate::m::x::Thing')).toBe('src/m/x.rs');
  expect(at('src/m/mod.rs', 'mod x')).toBe('src/m/x.rs');
});

it('reads manifests', () => {
  expect(parseManifest('package.json', '{\n "dependencies": {\n  "a": "^1.2.3"\n },\n "devDependencies": { "b": "2" }\n}')).toMatchObject([{ name: 'a', version: '^1.2.3', dev: false, line: 3 }, { name: 'b', dev: true }]);
  expect(parseManifest('requirements.txt', '# x\nflask==2.0.1\nrequests>=2 ; python_version > "3"')).toMatchObject([{ name: 'flask', version: '==2.0.1', line: 2 }, { name: 'requests', version: '>=2' }]);
  expect(parseManifest('go.mod', 'module x\nrequire (\n\tgithub.com/a/b v1.2.3\n)')).toMatchObject([{ name: 'github.com/a/b', version: 'v1.2.3' }]);
  expect(parseManifest('Cargo.toml', '[package]\nversion = "1"\n[dependencies]\nserde = { version = "1.0.1" }')).toMatchObject([{ name: 'serde', version: '1.0.1' }]);
  expect(parseManifest('package.json', '{broken')).toEqual([]);
  expect([lowestVersion('^1.2.3'), lowestVersion('==2.0'), lowestVersion('*'), lowestVersion('workspace:*'), lowestVersion('<2')]).toEqual([{ version: '1.2.3', exact: false }, { version: '2.0', exact: true }, null, null, null]);
});

describe('validation', () => {
  const content = 'function a(x) {\n  if (!x) return;\n  use(x.y);\n}\n\nfunction b() {\n  return 1;\n}\n';
  const patch = '@@ -1,3 +1,4 @@\n function a(x) {\n+  if (!x) return;\n   use(x.y);\n }';
  const file = () => changedFile({ path: 'a.js', status: 'modified', raw: content, content, base: '', hunks: parsePatch(patch) });
  const draft = (d: Partial<Draft>): Draft => ({ title: 'Title here', description: 'd', path: 'a.js', startLine: 2, endLine: 2, severity: 'high', category: 'bug', confidence: 0.9, explanation: 'e', evidence: 'if (!x) return;', suggestion: null, source: 'ai', reviewer: 'generalist', ...d });
  const run = async (d: Partial<Draft>) => validate(draft(d), new Map([['a.js', await file()]]));
  const ok = async (d: Partial<Draft>) => {
    const r = await run(d);
    if (!r.ok) throw new Error(r.reason);
    return r.finding;
  };

  it.each([
    ['another file', { path: 'nope.js' }, /not part of the change/],
    ['invented code', { evidence: 'x.explode()' }, /not in the file/],
    ['a bare brace', { evidence: '}' }, /not in the file/],
    ['code outside the diff', { evidence: 'return 1;', startLine: 7, endLine: 7 }, /outside the change/],
  ])('refuses %s', async (_, d, reason) => expect(await run(d)).toMatchObject({ ok: false, reason: expect.stringMatching(reason) }));

  it('trusts the quote over the line number, and drops a suggestion written for other lines', async () => {
    expect(await ok({ startLine: 40, endLine: 41, suggestion: 'x' })).toMatchObject({ startLine: 2, endLine: 2, suggestion: null });
  });
  it('accepts a path with a diff prefix and a quote with the gutter', async () => {
    expect(await ok({ path: 'b/a.js', evidence: '    2 + |   if (!x) return;' })).toMatchObject({ path: 'a.js', original: '  if (!x) return;' });
  });
  it('keeps a valid suggestion and removes ones that break, repeat or hide code', async () => {
    expect((await ok({ suggestion: '```js\n  if (x == null) return;\n```' })).suggestion).toBe('  if (x == null) return;');
    expect((await ok({ suggestion: '  if (x == null return;' })).suggestion).toBeNull();
    expect((await ok({ suggestion: 'if (!x)  return;' })).suggestion).toBeNull();
    expect((await ok({ suggestion: 'const k = "[REDACTED]";' })).suggestion).toBeNull();
  });
  it('picks the occurrence nearest the claimed line', () => expect(locate('foo()\nbar()\nfoo()\n', 'foo()', 3)).toEqual({ start: 3, end: 3 }));

  it('merges the same problem and keeps different ones', async () => {
    const a = await ok({ title: 'Null value is not handled', confidence: 0.7 });
    const b = await ok({ title: 'Null value not handled here', severity: 'critical', startLine: 2, endLine: 3 });
    const c = await ok({ title: 'Wrong operator precedence', description: 'totally separate topic', category: 'performance' });
    const out = dedupe([a, b, c]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ severity: 'critical', agreed: 2 });
  });
  it('applies thresholds and says why', async () => {
    const f = [await ok({}), { ...(await ok({})), confidence: 0.3 }, { ...(await ok({})), severity: 'info' as const }] as Finding[];
    const r = applyThresholds(f, mergeSettings(RepoSettings.parse({}), null).settings, 0.6);
    expect(r.kept).toHaveLength(1);
    expect(r.dropped.map((d) => d.reason)).toEqual(['is below the confidence threshold', 'is below the severity threshold']);
  });
});

describe('published text', () => {
  it('cannot mention people, link out, embed images or close issues', () => {
    const out = clean('Ask @octocat, see [here](https://evil.test/x) ![p](https://evil.test/i.png?leak=1) <img src=x> https://evil.test fixes #12');
    expect(out).not.toMatch(/@octocat|\]\(|<img|#12/);
    expect(out).toContain('`https://evil.test`');
  });
  it('leaves code alone', () => expect(clean('Use `@Injectable()` and `a < b`')).toBe('Use `@Injectable()` and `a < b`'));
  it('fences code that contains fences', () => expect(fence('```\nx\n```')).toBe('````\n```\nx\n```\n````'));
  it('offers a one-click suggestion only when the lines match', () => {
    const f = { title: 'T', description: 'd', explanation: 'e', severity: 'high', confidence: 0.9, category: 'bug', source: 'ai', suggestion: 'x', startLine: 1, endLine: 2 } as Finding;
    expect(commentBody(f, true)).toContain('```suggestion');
    expect(commentBody(f, false)).not.toContain('```suggestion');
  });
});

describe('applying an edit', () => {
  it('follows code that moved, and refuses to guess', () => {
    expect(applyEdit('new\na\nb', 1, 'a', 'A')).toEqual({ content: 'new\nA\nb', startLine: 2 });
    expect(applyEdit('a\nb\na', 2, 'a', 'A')).toBeNull();
    expect(applyEdit('b', 1, 'a', 'A')).toBeNull();
  });
  it('keeps line endings and supports deletion', () => {
    expect(applyEdit('a\r\nb\r\n', 1, 'a', 'x\ny')!.content).toBe('x\r\ny\r\nb\r\n');
    expect(applyEdit('a\nb\nc', 2, 'b', '')!.content).toBe('a\nc');
  });
});

it('reports only habits most of the code follows', () => {
  const file = "const a = 'x';\nif (a) {\n  run();\n  const b = 'y';\n}\n".repeat(20);
  expect(conventions('TypeScript', new Map([['src/a.ts', file]]), ['src/a.ts', '.prettierrc', 'src/a.test.ts'])).toEqual([
    expect.stringContaining('2 spaces'), expect.stringContaining('semicolons (100%'), expect.stringContaining('single'), 'Configured tools: Prettier', 'Tests: 1 test files',
  ]);
});
