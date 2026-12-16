import assert from 'node:assert/strict';
import test from 'node:test';
import { TEXT_TYPES, resolveTextTypeLevel } from '../src/features/notes/textTypes.ts';

function activeLevel(level: number | null) {
  return (name: string, attrs?: Record<string, unknown>) => name === 'heading' && attrs?.level === level;
}

test('文本类型覆盖正文与 H1–H3', () => {
  assert.deepEqual(TEXT_TYPES.map(item => item.level), [0, 1, 2, 3]);
  assert.deepEqual(TEXT_TYPES.map(item => item.label), ['正文', '一级标题', '二级标题', '三级标题']);
});

test('选区文本类型解析：h1 / h2 / h3 与正文互不混淆', () => {
  assert.equal(resolveTextTypeLevel(activeLevel(1)), 1);
  assert.equal(resolveTextTypeLevel(activeLevel(2)), 2);
  assert.equal(resolveTextTypeLevel(activeLevel(3)), 3);
});

test('非标题块（段落/列表等）回落为正文', () => {
  assert.equal(resolveTextTypeLevel(() => false), 0);
  assert.equal(resolveTextTypeLevel(activeLevel(null)), 0);
});
