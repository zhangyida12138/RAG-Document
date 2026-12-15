import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as Y from 'yjs';
import {
  BOARD_FALLBACK,
  EMPTY_BLOCK_EXCERPT,
  LINK_FALLBACK,
  blockExcerpt,
} from '../src/store/blockExcerpt.ts';

const BLOCK = '11111111-1111-4111-8111-111111111111';
const TARGET = '22222222-2222-4222-8222-222222222222';

function snapshot(build: (root: Y.XmlFragment) => void): Buffer {
  const doc = new Y.Doc();
  build(doc.getXmlFragment('default'));
  return Buffer.from(Y.encodeStateAsUpdate(doc));
}

function paragraphWith(root: Y.XmlFragment, name: string, attrs: Record<string, string>) {
  const p = new Y.XmlElement('paragraph');
  p.setAttribute('blockId', BLOCK);
  const child = new Y.XmlElement(name);
  for (const [key, value] of Object.entries(attrs)) child.setAttribute(key, value);
  p.insert(0, [child]);
  root.insert(0, [p]);
}

test('普通文本块仍取文本内容', async () => {
  const snap = snapshot(root => {
    const p = new Y.XmlElement('paragraph');
    p.setAttribute('blockId', BLOCK);
    p.insert(0, [new Y.XmlText('你好批注')]);
    root.insert(0, [p]);
  });
  assert.equal(await blockExcerpt(snap, BLOCK), '你好批注');
});

test('链接节点（站外 URL）展示链接地址', async () => {
  const snap = snapshot(root =>
    paragraphWith(root, 'pageReference', { targetId: 'https://example.org/post', mode: 'url' }));
  assert.equal(await blockExcerpt(snap, BLOCK), 'https://example.org/post');
});

test('链接节点（站内引用）展示目标标题', async () => {
  const snap = snapshot(root => paragraphWith(root, 'pageReference', { targetId: TARGET, mode: 'title' }));
  const quote = await blockExcerpt(snap, BLOCK, async id =>
    id === TARGET ? { title: '项目周报', board: false } : null);
  assert.equal(quote, '项目周报');
});

test('站内引用目标是画板时展示画板标题', async () => {
  const snap = snapshot(root => paragraphWith(root, 'pageReference', { targetId: TARGET, mode: 'title' }));
  const quote = await blockExcerpt(snap, BLOCK, async () => ({ title: '方案画板', board: true }));
  assert.equal(quote, '方案画板');
});

test('链接目标无标题时兜底【链接】', async () => {
  const snap = snapshot(root => paragraphWith(root, 'pageReference', { targetId: TARGET, mode: 'title' }));
  assert.equal(await blockExcerpt(snap, BLOCK, async () => ({ title: '', board: false })), LINK_FALLBACK);
  assert.equal(await blockExcerpt(snap, BLOCK, async () => null), LINK_FALLBACK);
  const bad = snapshot(root => paragraphWith(root, 'pageReference', { targetId: '', mode: 'title' }));
  assert.equal(await blockExcerpt(bad, BLOCK, async () => null), LINK_FALLBACK);
});

test('画板节点展示标题，无标题兜底【画板】', async () => {
  const withTitle = snapshot(root => paragraphWith(root, 'inlineBoard', { id: TARGET, title: '系统架构' }));
  assert.equal(await blockExcerpt(withTitle, BLOCK), '系统架构');
  const noTitle = snapshot(root => paragraphWith(root, 'inlineBoard', { id: TARGET }));
  assert.equal(await blockExcerpt(noTitle, BLOCK), BOARD_FALLBACK);
});

test('画板节点自身带 blockId 时同样生效', async () => {
  const snap = snapshot(root => {
    const board = new Y.XmlElement('inlineBoard');
    board.setAttribute('blockId', BLOCK);
    board.setAttribute('id', TARGET);
    root.insert(0, [board]);
  });
  assert.equal(await blockExcerpt(snap, BLOCK), BOARD_FALLBACK);
});

test('其他无文本块保持原有兜底文案', async () => {
  const snap = snapshot(root => {
    const p = new Y.XmlElement('paragraph');
    p.setAttribute('blockId', BLOCK);
    root.insert(0, [p]);
  });
  assert.equal(await blockExcerpt(snap, BLOCK), EMPTY_BLOCK_EXCERPT);
});
