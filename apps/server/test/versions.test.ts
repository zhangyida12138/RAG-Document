import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import { yDocToProsemirrorJSON } from '@tiptap/y-tiptap';
import { delta, revert } from '../src/store/versions.ts';
import { restoreBody } from '../src/live.ts';

test('逆补丁可还原跨 UTF-8 字节边界、删除、插入和大段改写', async () => {
  for (const [a,b] of [['旧🌎文','新🌏文'], ['空白',''], ['', '新增'], ['相同','相同'],
    ['前' + '被删除的内容'.repeat(30000) + '后','前后']] as const) {
    const old = Buffer.from(a), next = Buffer.from(b);
    const patch = await delta(old, next);
    assert.deepEqual(await revert(next, patch), old);
    patch[8] = patch[8]! ^ 1;
    await assert.rejects(revert(next, patch));
  }
});

function base() {
  const doc = new Y.Doc();
  const paragraph = new Y.XmlElement('paragraph');
  const text = new Y.XmlText();
  doc.getXmlFragment('default').insert(0, [paragraph]);
  paragraph.insert(0, [text]);
  text.insert(0, '当前正文');
  doc.getMap('board:example').set('keep', '画板内容');
  return doc;
}

test('恢复 Markdown 保留空行和语法，原会话可直接合并更新', () => {
  const client = base();
  const target = MARKDOWN_PREFIX + '## 旧版\n\n**正文**\n';
  const result = restoreBody(Buffer.from(Y.encodeStateAsUpdate(client)), target, MARKDOWN_PREFIX + '当前正文', true);
  assert.equal(result.content, target);
  Y.applyUpdate(client, result.update);
  const reloaded = new Y.Doc();
  Y.applyUpdate(reloaded, result.bytes);
  assert.deepEqual(yDocToProsemirrorJSON(client, 'default'), yDocToProsemirrorJSON(reloaded, 'default'));
  assert.equal(client.getMap('board:example').get('keep'), '画板内容');
});

test('富文本恢复保留样式，禁止通过历史绕过画板权限', () => {
  const snapshot = Buffer.from(Y.encodeStateAsUpdate(base()));
  const prefix = 'ragdoc:tiptap:1\n';
  const content = [{ type: 'heading', attrs: { level: 2 },
    content: [{ type: 'text', text: '旧标题', marks: [{ type: 'bold' }] }] }];
  const result = restoreBody(snapshot, prefix + JSON.stringify({ type: 'doc', content }), '当前正文', true);
  const heading = JSON.parse(result.content.slice(prefix.length)).content[0];
  assert.equal(heading.type, 'heading');
  assert.equal(heading.attrs.level, 2);
  assert.equal(heading.content[0].marks[0].type, 'bold');
  const embedded = { type: 'inlineBoard', attrs: { id: crypto.randomUUID() } };
  const target = prefix + JSON.stringify({ type: 'doc', content: [embedded] });
  assert.throws(() => restoreBody(snapshot, target, '当前正文', false), /画板/);
});
