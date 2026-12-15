import { openTab } from './useDocumentClick.ts';
import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, Group, Menu, Modal, SegmentedControl, Select, TextInput, Stack, Text } from '@mantine/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type Editor, type NodeViewProps } from '@tiptap/react';
import { DOMSerializer } from '@tiptap/pm/model';
import { Globe, FileText, PenTool, Settings2, Check } from 'lucide-react';
import * as Y from 'yjs';
import { referenceId, referenceUrl, referenceModes, type ReferenceMode, type ReferenceTarget } from '@ragdoc/contracts';
import { postJson, requestJson } from '../../api/http.ts';
import { message } from '../../components/message.tsx';
import { BoardThumbnail } from './InlineBoard.tsx';
import { readDocument } from './documentFormat.ts';
import { linkTarget, pageReference } from './referenceNode.ts';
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
  const linkInput = useRef<HTMLInputElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [input, setInput] = useState('');
  const targetId = input.trim() ? linkTarget(input) : selected;
  function insert() {
    if (!targetId || editor.isDestroyed || !editor.isEditable) return;
    const node = { type: 'pageReference', attrs: { targetId, mode } };
    if (!editor.chain().focus().insertContentAt(editor.state.selection.to, node).run())
      return message.error('无法在当前位置插入引用');
    close();
  }
  return (
    <Modal opened centered title="引用页面" onClose={close} returnFocus={false}>
      <Stack>
        <TextInput ref={linkInput} data-autofocus label="链接地址" placeholder="粘贴文章、画板或网页 URL" value={input}
          onChange={e => { setInput(e.currentTarget.value); setSelected(null); }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) insert(); }} />
        <Select searchable dropdownOpened={searchOpen}
          onDropdownOpen={() => setSearchOpen(true)} onDropdownClose={() => setSearchOpen(false)}
          onPaste={e => {
            const value = e.clipboardData.getData('text/plain').trim();
            if (linkTarget(value)) {
              e.preventDefault();
              setInput(value);
              setSelected(null);
              setSearchOpen(false);
              linkInput.current?.focus();
            }
          }} label="文章或画板" placeholder="搜索标题或空间"
          nothingFoundMessage={targets ? '没有可引用的页面' : '加载中…'}
          data={(targets ?? []).map(n => ({ value: n.id,
            label: [n.title, n.name !== n.title && n.name, n.board ? '画板' : '文章', n.space || '个人空间'].filter(Boolean).join(' · ') }))}
          value={selected} onChange={value => { setSelected(value); if (value) setInput(''); }} />
        <SegmentedControl fullWidth aria-label="展示方式" value={mode}
          data={referenceModes.map(value => ({ value, label: labels[value] }))}
          onChange={value => setMode(value as ReferenceMode)} />
        <Text size="xs" c="dimmed">引用不会授予访问权限。按住 Ctrl 点击或双击可在新窗口打开。</Text>
        <Group justify="end">
          <Button variant="default" onClick={close}>取消</Button>
          <Button disabled={!targetId} onClick={insert}>插入引用</Button>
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

type WebPage = ReferenceTarget & { image?: string };
const previews = new Map<string, Promise<Partial<WebPage>>>();
function webMetadata(url: string) {
  let request = previews.get(url);
  if (!request) {
    request = postJson<Partial<WebPage>>('/api/link-preview', { url }).catch(() => ({}));
    if (previews.size >= 100) previews.delete(previews.keys().next().value!);
    previews.set(url, request);
    setTimeout(() => { if (previews.get(url) === request) previews.delete(url); }, 300000);
  }
  return request;
}

function WebImage({ image, host }: { image?: string; host: string }) {
  const [failed, setFailed] = useState(false);
  return image && !failed
    ? <img className={styles.cover} src={image} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setFailed(true)} />
    : <span className={styles.site}><Globe size={36} />{host}</span>;
}

function ReferenceView({ node, editor, updateAttributes, selected }: NodeViewProps) {
  const { targetId, mode } = node.attrs;
  const [result, setResult] = useState<WebPage | null>();
  const external = referenceUrl(targetId);
  const href = external?.href;
  const preview = mode === 'thumbnail';
  useEffect(() => {
    let sequence = 0;
    if (href) {
      if (mode !== 'url' && new URL(href).origin !== location.origin) {
        void webMetadata(href).then(meta => {
          if (!sequence) setResult({ id: href, title: meta.title || new URL(href).hostname, image: meta.image });
        });
      }
      return () => { sequence++; };
    }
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
  }, [targetId, preview, href, mode]);
  const target: WebPage | null = result && result.id === targetId ? result :
    external ? { id: external.href, title: external.hostname } : null;
  const url = href || (target && address(target));
  const Icon = external ? Globe : target?.board ? PenTool : FileText;
  function open() {
    if (url) openTab(url);
  }
  return (
    <NodeViewWrapper as="span" className={styles.wrapper} data-selected={selected} contentEditable={false}>
      {target && url ? (
        <span role="link" tabIndex={0} className={preview ? styles.card : styles.link}
          title={url + ' · Ctrl + 单击或双击打开页面'}
          onClick={e => { if ((e.ctrlKey || e.metaKey) && e.detail < 2) open(); }}
          onDoubleClick={e => { if (!e.ctrlKey && !e.metaKey) open(); }}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); open(); } }}>
          {preview && (
            <span className={styles.preview} aria-hidden="true">
              {external ? <WebImage key={url} image={target.image} host={external.hostname} /> : target.board ? <BoardImage snapshot={target.snapshot} /> :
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
