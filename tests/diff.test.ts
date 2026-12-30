import { expect, it } from 'vitest';
import { alignLineDiff, buildLineDiff } from '../src/utils/lineDiff';

function check(left: string, right: string) {
  const diff = buildLineDiff(left, right);
  expect(diff.filter(r => r.type !== 'added').map(r => r.left).join('\n')).toBe(left);
  expect(diff.filter(r => r.type !== 'removed').map(r => r.right).join('\n')).toBe(right);
  const aligned = alignLineDiff(diff);
  expect(aligned.filter(r => r.leftLine != null).map(r => r.left).join('\n')).toBe(left);
  expect(aligned.filter(r => r.rightLine != null).map(r => r.right).join('\n')).toBe(right);
  return diff.filter(r => r.type !== 'context');
}

it('reconstructs both documents, including trailing newlines and repeated lines', () => {
  for (const a of ['', 'A', 'B\n', 'A\nB\nC', '\nA\nA\nA']) {
    for (const b of ['', 'A', 'B\n', 'B\nC\nA', 'A\n\nA\nA']) check(a, b);
  }
  expect(check('a\nb\nc', 'a\nd\nc').map(r => r.type)).toEqual(['removed', 'added']);
});

it('compares edits 49k lines apart without allocating a quadratic matrix', () => {
  const a = Array.from({ length: 50000 }, (_, i) => '第 ' + i + ' 行');
  const b = a.slice();
  b[0] = 'BEGIN';
  b[24999] = 'MIDDLE';
  b[49999] = 'END';
  b.splice(300, 0, 'ADDED');
  expect(check(a.join('\n'), b.join('\n'))).toHaveLength(7);
  expect(check('旧\n'.repeat(10000), '新\n'.repeat(10000))).toHaveLength(20000);
});

it('pairs changes side by side, without joining edits across a context line', () => {
  const rows = alignLineDiff(buildLineDiff('a\nb\n\nc\nd', 'B\n\nc\nD\nE'));
  expect(rows.map(r => [r.leftLine, r.rightLine])).toEqual([[1, 1], [2, null], [3, 2], [4, 3], [5, 4], [null, 5]]);
});
