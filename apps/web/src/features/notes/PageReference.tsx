import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, Group, Menu, Modal, SegmentedControl, Select, Stack, Text } from '@mantine/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type Editor, type NodeViewProps } from '@tiptap/react';
import { DOMSerializer } from '@tiptap/pm/model';
import { FileText, PenTool, Settings2, Check } from 'lucide-react';
import * as Y from 'yjs';
import { referenceId, referenceModes, type ReferenceMode, type ReferenceTarget } from '@ragdoc/contracts';
import { requestJson } from '../../api/http.ts';
import { message } from '../../components/message.tsx';
import { BoardThumbnail } from './InlineBoard.tsx';
import { readDocument } from './documentFormat.ts';
import { pageReference } from './referenceNode.ts';
import styles from './PageReference.module.css';

const labels = { title: '标题', url: 'URL', thumbnail: '缩略图' };
function address(target: ReferenceTarget) {
  const url = new URL('/', location.origin);
  if (target.spaceId) url.searchParams.set('space', target.spaceId);
  url.hash = target.id;
  return url.href;
}

export function ReferencePicker({ editor, close }: { editor: Editor; close: () => void }) {
  const [targets, setTargets] = useState<ReferenceTarget[]>();
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<ReferenceMode>('title');
  useEffect(() => {
    let active = true;
    requestJson<{ notes: ReferenceTarget[] }>('/api/notes?references=1').then(({ notes }) => {
      if (active) setTargets(notes.filter(n => n.id !== location.hash.slice(1)));
    }).catch(error => {
      if (active) { setTargets([]); message.error(error.message); }
    });
    return () => { active = false; };
  }, []);
  const target = targets?.find(n => n.id === selected);
  function insert() {
    if (!target || editor.isDestroyed || !editor.isEditable) return;
    const node = { type: 'pageReference', attrs: { targetId: target.id, mode } };
    if (!editor.chain().focus().insertContentAt(editor.state.selection.to, node).run())
      return message.error('无法在当前位置插入引用');
    close();
  }
  return (
    <Modal opened centered title="引用页面" onClose={close} returnFocus={false}>
      <Stack>
        <Select data-autofocus searchable label="文章或画板" placeholder="搜索标题或空间"
          nothingFoundMessage={targets ? '没有可引用的页面' : '加载中…'}
          data={(targets ?? []).map(n => ({ value: n.id,
            label: [n.title, n.name !== n.title && n.name, n.board ? '画板' : '文章', n.space || '个人空间'].filter(Boolean).join(' · ') }))}
          value={selected} onChange={setSelected} />
        <SegmentedControl fullWidth aria-label="展示方式" value={mode}
          data={referenceModes.map(value => ({ value, label: labels[value] }))}
          onChange={value => setMode(value as ReferenceMode)} />
        <Text size="xs" c="dimmed">引用不会授予访问权限。按住 Ctrl 点击或双击可在新窗口打开。</Text>
        <Group justify="end">
          <Button variant="default" onClick={close}>取消</Button>
          <Button disabled={!target} onClick={insert}>插入引用</Button>
        </Group>
      </Stack>
    </Modal>
  );
}

function BoardImage({ snapshot }: { snapshot?: string }) {
  const [doc, setDoc] = useState<Y.Doc>();
  useEffect(() => {
    const next = new Y.Doc();
    if (snapshot) Y.applyUpdate(next, Uint8Array.from(atob(snapshot), ch => ch.charCodeAt(0)));
    setDoc(next);
    return () => next.destroy();
  }, [snapshot]);
  return doc ? <BoardThumbnail doc={doc} mapKey="shapes" height={148} readOnly /> : null;
}

function ArticleImage({ editor, content }: { editor: Editor; content: string }) {
  const host = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const doc = readDocument(editor.schema, content);
    const serializer = DOMSerializer.fromSchema(editor.schema);
    const fragment = document.createDocumentFragment();
    for (let i = 0; i < Math.min(doc.childCount, 8); i++) {
      fragment.append(serializer.serializeNode(doc.child(i)));
    }
    host.current?.replaceChildren(fragment);
  }, [editor, content]);
  return <span inert ref={host} className={styles.paper} />;
}

function ReferenceView({ node, editor, updateAttributes, selected }: NodeViewProps) {
  const { targetId, mode } = node.attrs;
  const [result, setResult] = useState<ReferenceTarget | null>();
  const preview = mode === 'thumbnail';
  useEffect(() => {
    let sequence = 0;
    async function refresh() {
      const request = ++sequence;
      try {
        if (typeof targetId !== 'string' || !referenceId.test(targetId)) throw Error();
        const { note } = await requestJson<{ note: ReferenceTarget }>(
          '/api/notes/' + targetId + '?reference=' + (preview ? 'thumbnail' : 'title'));
        if (request === sequence) setResult(note);
      } catch {
        if (request === sequence) setResult(null);
      }
    }
    setResult(undefined);
    void refresh();
    window.addEventListener('focus', refresh);
    return () => {
      sequence++;
      window.removeEventListener('focus', refresh);
    };
  }, [targetId, preview]);
  const target = result?.id === targetId ? result : null;
  const url = target && address(target);
  const Icon = target?.board ? PenTool : FileText;
  function open() {
    if (url) window.open(url, '_blank', 'popup,noopener,noreferrer');
  }
  return (
    <NodeViewWrapper as="span" className={styles.wrapper} data-selected={selected} contentEditable={false}>
      {target && url ? (
        <span role="link" tabIndex={0} className={preview ? styles.card : styles.link}
          title="Ctrl + 单击或双击打开页面"
          onClick={e => { if ((e.ctrlKey || e.metaKey) && e.detail < 2) open(); }}
          onDoubleClick={e => { if (!e.ctrlKey && !e.metaKey) open(); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); open(); } }}>
          {preview && (
            <span className={styles.preview} aria-hidden="true">
              {target.board ? <BoardImage snapshot={target.snapshot} /> :
                <ArticleImage editor={editor} content={target.content || ''} />}
            </span>
          )}
          <span className={styles.caption}>
            <Icon size={15} />
            <span>{mode === 'url' ? url : target.title || target.name}</span>
          </span>
        </span>
      ) : <span className={styles.missing}>{result === undefined ? '加载引用…' : '页面不存在或无访问权限'}</span>}
      {editor.isEditable && (
        <Menu position="bottom-end" shadow="md" withinPortal>
          <Menu.Target>
            <ActionIcon size="xs" color="gray" variant="subtle" aria-label="更改引用展示方式">
              <Settings2 size={14} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            {referenceModes.map(value => (
              <Menu.Item key={value} rightSection={value === mode && <Check size={14} />}
                onClick={() => updateAttributes({ mode: value })}>{labels[value]}</Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      )}
    </NodeViewWrapper>
  );
}

export const referenceExtension = pageReference.extend({
  addNodeView: () => ReactNodeViewRenderer(ReferenceView, { stopEvent: () => true }),
});
