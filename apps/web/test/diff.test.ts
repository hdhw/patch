import { expect, test } from 'vitest';
import { blockDiff, pair, parsePatch } from '../src/lib/diff.ts';

const patch = '@@ -3,4 +3,5 @@ function a\n one\n-two\n+2\n+2.5\n three\n@@ -20 +21 @@\n-x\n\\ No newline at end of file\n+-- y\n\\ No newline at end of file';

test('numbers lines on both sides of every hunk', () => {
  const [first, second] = parsePatch(patch);
  expect(first!.header).toBe('function a');
  expect(first!.lines.map((l) => [l.kind, l.old, l.new])).toEqual([['same', 3, 3], ['del', 4, null], ['add', null, 4], ['add', null, 5], ['same', 5, 6]]);
  expect(second!.lines).toEqual([{ kind: 'del', old: 20, new: null, text: 'x' }, { kind: 'add', old: null, new: 21, text: '-- y' }]);
});
test('pairs replaced lines and leaves the rest open', () => {
  expect(pair(parsePatch(patch)[0]!.lines).map(([a, b]) => [a?.text ?? null, b?.text ?? null])).toEqual([['one', 'one'], ['two', '2'], [null, '2.5'], ['three', 'three']]);
});
test('a block diff keeps shared ends and handles deletion and repeated lines', () => {
  expect(blockDiff('a\nb\nc', 'a\nB\nc', 10).map((l) => [l.kind, l.old, l.new, l.text])).toEqual([['same', 10, 10, 'a'], ['del', 11, null, 'b'], ['add', null, 11, 'B'], ['same', 12, 12, 'c']]);
  expect(blockDiff('a', '', 5)).toEqual([{ kind: 'del', old: 5, new: null, text: 'a' }]);
  expect(blockDiff('a\na', 'a', 1).map((l) => l.kind)).toEqual(['same', 'del']);
  expect(blockDiff('a', 'a\nb', 1).map((l) => [l.kind, l.new])).toEqual([['same', 1], ['add', 2]]);
});
