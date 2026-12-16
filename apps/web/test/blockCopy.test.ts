import assert from 'node:assert/strict';
import test from 'node:test';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import {
  blockClipboard,
  copyShortcut,
  handleBlockCopy,
  shouldCopyBlock,
  shouldRestoreSelection,
  writeClipboardEvent,
} from '../src/features/notes/blockCopy.ts';

function key(over: Partial<{ key: string; code: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; isComposing: boolean }> = {}) {
  return { key: 'c', code: 'KeyC', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, isComposing: false, ...over };
}

function fakeTarget(closest: (selector: string) => Element | null, contains: (node: unknown) => boolean = () => false) {
  return { closest, contains } as unknown as Element;
}

test('识别 Ctrl+C / Cmd+C，排除带 Shift/Alt 或输入法会话', () => {
  assert.equal(copyShortcut(key()), true);
  assert.equal(copyShortcut(key({ ctrlKey: false, metaKey: true })), true);
  assert.equal(copyShortcut(key({ shiftKey: true })), false);
  assert.equal(copyShortcut(key({ altKey: true })), false);
  assert.equal(copyShortcut(key({ ctrlKey: false })), false);
  assert.equal(copyShortcut(key({ key: 'v', code: 'KeyV' })), false);
  assert.equal(copyShortcut(key({ isComposing: true })), false);
});

test('块被整体选中且编辑器可编辑时才接管复制', () => {
  const dom = {} as HTMLElement;
  assert.equal(shouldCopyBlock({ isNodeSelection: true, editable: true, target: dom, editorDom: dom }), true);
  assert.equal(shouldCopyBlock({ isNodeSelection: false, editable: true, target: dom, editorDom: dom }), false);
  assert.equal(shouldCopyBlock({ isNodeSelection: true, editable: false, target: dom, editorDom: dom }), false);
});

test('焦点在输入框 / 对话框内时保留原生复制', () => {
  const dom = { contains: (node: unknown) => false } as unknown as HTMLElement;
  const input = fakeTarget(sel => (sel.includes('input') ? ({} as Element) : null));
  const dialog = fakeTarget(sel => (sel.includes('[role="dialog"]') ? ({} as Element) : null));
  const plain = fakeTarget(() => null);
  assert.equal(shouldCopyBlock({ isNodeSelection: true, editable: true, target: input, editorDom: dom }), false);
  assert.equal(shouldCopyBlock({ isNodeSelection: true, editable: true, target: dialog, editorDom: dom }), false);
  assert.equal(shouldCopyBlock({ isNodeSelection: true, editable: true, target: plain, editorDom: dom }), true);
});

test('块选区：Ctrl+C 走同步 copy 事件写入并保留完整代码块内容', () => {
  const schema = getSchema([StarterKit]);
  const code = schema.nodes.codeBlock.create({ language: 'ts' }, schema.text('const x = 1;'));
  const doc = schema.nodes.doc.create(null, [code]);
  const view = {
    state: { selection: NodeSelection.create(doc, 0) },
    serializeForClipboard: () => {
      throw new Error('代码块不应依赖 serializeForClipboard');
    },
  } as unknown as EditorView;

  const data = blockClipboard(view);
  assert.ok(data);
  assert.match(data.html, /<pre><code/);
  assert.equal(data.text, 'const x = 1;');

  const written: Record<string, string> = {};
  let prevented = false;
  const event = {
    clipboardData: {
      setData: (type: string, value: string) => {
        written[type] = value;
      },
    },
    preventDefault: () => {
      prevented = true;
    },
  } as unknown as ClipboardEvent;

  assert.equal(writeClipboardEvent(event, data), true);
  assert.equal(written['text/html'], data.html);
  assert.equal(written['text/plain'], data.text);
  assert.equal(prevented, true);
});

test('焦点在编辑器外的块手柄上时，document 级 copy 仍能接管并写入代码块 HTML', () => {
  const schema = getSchema([StarterKit]);
  const code = schema.nodes.codeBlock.create({ language: 'ts' }, schema.text('const x = 1;'));
  const doc = schema.nodes.doc.create(null, [code]);
  const view = {
    state: { selection: NodeSelection.create(doc, 0) },
    editable: true,
    dom: { contains: () => false },
    serializeForClipboard: () => {
      throw new Error('代码块不应依赖 serializeForClipboard');
    },
  } as unknown as EditorView;

  const written: Record<string, string> = {};
  let prevented = false;
  const copyEvent = (target: Element) =>
    ({
      target,
      clipboardData: {
        setData: (type: string, value: string) => {
          written[type] = value;
        },
      },
      preventDefault: () => {
        prevented = true;
      },
    }) as unknown as ClipboardEvent;

  assert.equal(handleBlockCopy(view, copyEvent(fakeTarget(() => null))), true);
  assert.equal(prevented, true);
  assert.match(written['text/html'] ?? '', /<pre><code/);
  assert.equal(written['text/plain'], 'const x = 1;');

  const inInput = fakeTarget(sel => (sel.includes('input') ? ({} as Element) : null));
  assert.equal(handleBlockCopy(view, copyEvent(inInput)), false);
});

test('非块选区不接管 copy 事件，剪贴板缺失时退回浏览器默认', () => {
  const schema = getSchema([StarterKit]);
  const doc = schema.nodes.doc.create(null, [
    schema.nodes.paragraph.create(null, schema.text('hello')),
  ]);
  const view = {
    state: { selection: TextSelection.create(doc, 1, 3) },
    serializeForClipboard: () => {
      throw new Error('文本选区不走块复制');
    },
  } as unknown as EditorView;

  assert.equal(blockClipboard(view), null);
  const event = { clipboardData: null, preventDefault: () => assert.fail('不应阻止默认') } as unknown as ClipboardEvent;
  assert.equal(writeClipboardEvent(event, { html: '<p>a</p>', text: 'a' }), false);
});

test('复制后选区被折叠成空光标时恢复块选中态', () => {
  assert.equal(
    shouldRestoreSelection({ before: true, afterNode: false, afterEmpty: true, docUnchanged: true, focused: true }),
    true,
  );
  assert.equal(
    shouldRestoreSelection({ before: true, afterNode: false, afterEmpty: true, docUnchanged: false, focused: true }),
    false,
  );
  assert.equal(
    shouldRestoreSelection({ before: true, afterNode: false, afterEmpty: true, docUnchanged: true, focused: false }),
    false,
  );
  assert.equal(
    shouldRestoreSelection({ before: true, afterNode: true, afterEmpty: false, docUnchanged: true, focused: true }),
    false,
  );
});
