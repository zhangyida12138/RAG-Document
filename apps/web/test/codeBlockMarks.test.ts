import assert from 'node:assert/strict';
import test from 'node:test';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle, Color, FontFamily } from '@tiptap/extension-text-style';
import { MarkedCodeBlockLowlight, CODE_BLOCK_MARKS, renderCodeBlockMarkdown } from '../src/features/notes/codeBlockMarks.ts';
import { prefix, readDocument } from '../src/features/notes/documentFormat.ts';

const schema = getSchema([
  StarterKit.configure({ codeBlock: false }),
  TextStyle,
  Color,
  FontFamily,
  MarkedCodeBlockLowlight,
]);

test('代码块放开颜色 / 字体 / 粗体 / 斜体 / 删除线等行内 mark', () => {
  const allowed = String(schema.nodes.codeBlock!.spec.marks ?? '').split(/\s+/);
  for (const name of CODE_BLOCK_MARKS.split(' ')) {
    assert.ok(allowed.includes(name), `代码块应允许 mark: ${name}`);
    assert.ok(schema.marks[name], `schema 应包含 mark: ${name}`);
  }
});

test('代码块内选中文字可应用颜色与字体，并随 JSON 序列化往返', () => {
  const marks = [
    schema.marks.italic!.create(),
    schema.marks.textStyle!.create({ color: '#ff0000', fontFamily: 'serif' }),
  ];
  const code = schema.nodes.codeBlock!.create({ language: 'ts' }, schema.text('const x = 1', marks));
  const doc = schema.nodes.doc!.create(null, [code]);
  assert.doesNotThrow(() => doc.check());
  const restored = readDocument(schema, prefix + JSON.stringify(doc.toJSON()));
  assert.equal(restored.textContent, 'const x = 1');
  const first = restored.firstChild!.firstChild!;
  assert.equal(first.marks.length, 2);
  const textStyleMark = first.marks.find((m) => m.type.name === 'textStyle');
  assert.ok(textStyleMark, '应保留 textStyle mark');
  assert.equal(textStyleMark!.attrs.color, '#ff0000');
  assert.equal(textStyleMark!.attrs.fontFamily, 'serif');
  assert.ok(first.marks.some((m) => m.type.name === 'italic'), '应保留 italic mark');
});

test('代码块 Markdown 序列化忽略行内 mark，不污染代码围栏', () => {
  const md = renderCodeBlockMarkdown({
    attrs: { language: 'ts' },
    content: [
      { text: 'let a = 1', marks: [{ type: 'bold' }] } as { text?: string | null },
      { text: ';' },
    ],
  });
  assert.equal(md, '```ts\nlet a = 1;\n```');
});
