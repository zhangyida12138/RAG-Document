import { bindFind } from './findCommands.ts';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Node } from '@tiptap/pm/model';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ActionIcon, Button, Paper, Portal, TextInput } from '@mantine/core';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, X } from 'lucide-react';
import styles from './FindPanel.module.css';

type Hit = { from: number; to: number };
type Results = { query: string; hits: Hit[]; index: number; highlights: DecorationSet };
const empty: Results = { query: '', hits: [], index: 0, highlights: DecorationSet.empty };
const find = new PluginKey<Results>('documentFind');

// 相邻文本即使样式不同也一起搜索，换行、引用、图片等节点则隔开匹配。
function matches(doc: Node, query: string) {
  const hits: Hit[] = [];
  const pattern = new RegExp(query.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'giu');
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return;
    let text = '', start = 0;
    function flush() {
      for (const match of text.matchAll(pattern)) {
        const from = start + match.index;
        hits.push({ from, to: from + match[0].length });
      }
      text = '';
    }
    block.forEach((child, offset) => {
      if (!child.isText) return flush();
      if (!text) start = pos + 1 + offset;
      text += child.text;
    });
    flush();
    return false;
  });
  return hits;
}

export const findExtension = Extension.create({
  name: 'documentFind',
  addProseMirrorPlugins() {
    return [new Plugin<Results>({
      key: find,
      state: {
        init: () => empty,
        apply(tr, prev) {
          const action = tr.getMeta(find) as { query?: string; step?: number; after?: number } | undefined;
          const query = action?.query ?? prev.query;
          if (!query) return empty;
          if (!tr.docChanged && !action) return prev;
          const hits = tr.docChanged || query !== prev.query ? matches(tr.doc, query) : prev.hits;
          let index = query === prev.query ? prev.index : 0;
          const current = prev.hits[index];
          if (tr.docChanged && current) {
            const anchor = action?.after ?? tr.mapping.map(current.from, -1);
            index = Math.max(0, hits.findIndex(hit => hit.from >= anchor));
          }
          if (hits.length) index = (index + (action?.step ?? 0) + hits.length) % hits.length;
          else index = 0;
          const highlights = DecorationSet.create(tr.doc, hits.map(({ from, to }, i) =>
            Decoration.inline(from, to, { class: i === index ? styles.current! : styles.match! })));
          return { query, hits, index, highlights };
        },
      },
      props: { decorations: state => find.getState(state)?.highlights },
    })];
  },
});

function reveal(editor: Editor) {
  requestAnimationFrame(() => {
    if (!editor.isDestroyed) editor.view.dom.querySelector('.' + styles.current)?.scrollIntoView({
      block: 'center', inline: 'nearest',
    });
  });
}

export function FindRow({ input, label, query, index, count, change, close }: {
  input: React.RefObject<HTMLInputElement | null>;
  label: string;
  query: string;
  index: number;
  count: number;
  change: (action: { query?: string; step?: number }) => void;
  close: () => void;
}) {
  return (
    <>
      <TextInput ref={input} size="xs" aria-label={label} placeholder={label} value={query}
        onChange={e => change({ query: e.currentTarget.value })}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            change({ step: e.shiftKey ? -1 : 1 });
          }
        }} />
      <span className={styles.count} role="status">{count ? index + 1 : 0}/{count}</span>
      <ActionIcon variant="subtle" aria-label="上一个匹配" disabled={!count} onClick={() => change({ step: -1 })}>
        <ArrowUp size={16} />
      </ActionIcon>
      <ActionIcon variant="subtle" aria-label="下一个匹配" disabled={!count} onClick={() => change({ step: 1 })}>
        <ArrowDown size={16} />
      </ActionIcon>
      <ActionIcon color="gray" variant="subtle" aria-label="关闭查找"
        onClick={close}>
        <X size={16} />
      </ActionIcon>
    </>
  );
}

export function FindPanel({ editor, noteId, mode, setMode }: {
  editor: Editor;
  noteId: string;
  mode?: string;
  setMode?: (mode: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [opened, setOpened] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [replacement, setReplacement] = useState('');
  const { hits, query, index } = useSyncExternalStore(
    listener => {
      editor.on('transaction', listener);
      return () => { editor.off('transaction', listener); };
    },
    () => find.getState(editor.state) ?? empty,
  );

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.isComposing || editor.isDestroyed || event.key !== 'Escape') return;
      if (event.key === 'Escape' && opened) {
        event.preventDefault();
        event.stopPropagation();
        editor.view.dispatch(editor.state.tr.setMeta(find, { query: '' }));
        setOpened(false);
        editor.view.focus();
        return;
      }
    }
    window.addEventListener('keydown', shortcut, true);
    return () => window.removeEventListener('keydown', shortcut, true);
  }, [editor, opened]);

  useEffect(() => {
    if (mode === '预览' && !editor.isDestroyed) {
      editor.view.dispatch(editor.state.tr.setMeta(find, { query: '' }));
      setOpened(false);
    }
  }, [mode, editor]);

  useEffect(() => bindFind(noteId, command => {
    if (editor.isDestroyed) return;
    const { selection, doc, tr } = editor.state;
    const text = command.query ?? (editor.isFocused && !selection.empty && selection.$from.sameParent(selection.$to)
      ? doc.textBetween(selection.from, selection.to) : '');
    if (text) editor.view.dispatch(tr.setMeta(find, { query: text }));
    setMode?.('编辑');
    setOpened(true);
    setExpanded(command.replace && editor.isEditable);
    requestAnimationFrame(() => input.current?.select());
    reveal(editor);
  }), [editor, noteId, setMode]);

  function change(action: { query?: string; step?: number }) {
    editor.view.dispatch(editor.state.tr.setMeta(find, action));
    reveal(editor);
  }
  function replace(all: boolean) {
    const current = hits[index];
    if (!current || !editor.isEditable) return;
    const { tr, doc, schema } = editor.state;
    // 倒序写入同一个事务，保留首字符格式，替换后的文本不参与本轮匹配。
    for (const { from, to } of all ? hits.slice().reverse() : [current]) {
      if (replacement) tr.replaceWith(from, to, schema.text(replacement, doc.resolve(from).nodeAfter?.marks));
      else tr.delete(from, to);
    }
    editor.view.dispatch(tr.setMeta(find, { after: all ? 0 : current.from + replacement.length }));
    reveal(editor);
  }
  if (!opened) return null;
  const count = hits.length;
  return (
    <Portal>
      <Paper role="search" aria-label="文档查找和替换" className={styles.panel} p="xs" withBorder shadow="md" radius="md">
        <div className={styles.row}>
          {editor.isEditable && (
            <ActionIcon variant="subtle" color="gray" aria-label="展开替换" aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}>
              {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
            </ActionIcon>
          )}
          <FindRow input={input} label="查找正文" query={query} index={index} count={count}
            change={change} close={() => { change({ query: '' }); setOpened(false); editor.view.focus(); }} />
        </div>
        {expanded && editor.isEditable && (
          <div className={styles.row}>
            <TextInput size="xs" aria-label="替换为" placeholder="替换为" value={replacement}
              onChange={e => setReplacement(e.currentTarget.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) replace(false); }} />
            <Button size="compact-xs" variant="light" disabled={!count} onClick={() => replace(false)}>替换</Button>
            <Button size="compact-xs" disabled={!count} onClick={() => replace(true)}>全部替换</Button>
          </div>
        )}
      </Paper>
    </Portal>
  );
}
