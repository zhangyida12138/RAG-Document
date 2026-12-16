import test from 'node:test';
import assert from 'node:assert/strict';
import { schema } from '../src/live.ts';

// 复现：在代码块内给文字设置字体（textStyle + fontSize）、颜色、斜体后保存。
// 修复前服务端 schema 的 codeBlock 沿用 StarterKit 默认 marks: ''，
// yDocToProsemirrorJSON 还原出的文档在 parsed.check() 抛 RangeError，
// live.ts 把 RangeError 映射为 close(4009)，前端提示「文档超过限制，保存失败」。
test('代码块内 textStyle/fontSize/斜体/粗体/删除线 mark 能通过服务端 schema 校验', () => {
  const doc = schema.nodeFromJSON({
    type: 'doc',
    content: [{
      type: 'codeBlock',
      attrs: { language: 'ts' },
      content: [{
        type: 'text',
        text: 'const a = 1;',
        marks: [
          { type: 'textStyle', attrs: { color: '#ff0000', fontFamily: 'monospace', fontSize: '20px' } },
          { type: 'italic' },
          { type: 'bold' },
          { type: 'strike' },
        ],
      }],
    }],
  });
  assert.doesNotThrow(() => doc.check());
  const text = doc.firstChild!.firstChild!;
  assert.equal(text.marks.length, 4);
  assert.equal(text.marks.find(m => m.type.name === 'textStyle')?.attrs.fontSize, '20px');
});

test('旧文档中不带 mark 的代码块仍通过校验', () => {
  const doc = schema.nodeFromJSON({
    type: 'doc',
    content: [{ type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'plain' }] }],
  });
  assert.doesNotThrow(() => doc.check());
});

test('代码块内仍拒绝白名单外的 mark', () => {
  const doc = schema.nodeFromJSON({
    type: 'doc',
    content: [{
      type: 'codeBlock',
      attrs: { language: null },
      content: [{ type: 'text', text: 'x', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] }],
    }],
  });
  assert.throws(() => doc.check(), RangeError);
});
