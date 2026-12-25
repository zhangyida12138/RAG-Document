import assert from 'node:assert/strict';
import test from 'node:test';
import { mentions } from '../src/routes/backlinks.ts';

const id = '12345678-1234-1234-1234-abcdefabcdef';
const reference = { type: 'pageReference', attrs: { targetId: id } };
const text = (value: string) => ({ type: 'text', text: value });
const doc = (...content: unknown[]) => 'ragdoc:tiptap:1\n' + JSON.stringify({ type: 'doc', content });

test('跨层级统计引用，保留首次引用两侧的文本', () => {
  const block = { type: 'paragraph', content: [text('请'), text('查看'), reference, text('。')] };
  const nested = { type: 'column', content: [block] };
  assert.deepEqual(mentions(doc(nested, block), id), { count: 2, before: '请查看', after: '。' });
});

test('普通文本、代码、外链和损坏的内容不生成反向链接', () => {
  const external = { type: 'pageReference', attrs: { targetId: 'https://example.org/#' + id } };
  const content = doc({ type: 'paragraph', content: [text(id), external] },
    { type: 'codeBlock', content: [text(JSON.stringify(reference))] });
  for (const input of [content, 'ragdoc:tiptap:1\n{', 'ragdoc:markdown:1\n' + id])
    assert.equal(mentions(input, id), null);
});
