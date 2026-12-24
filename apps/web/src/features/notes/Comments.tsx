import { useEffect, useState } from 'react';
import { ActionIcon, Badge, Button, Drawer, Group, Indicator, Paper, Portal, SegmentedControl, Stack, Text, Textarea } from '@mantine/core';
import { MessageSquare, PencilLine, Reply } from 'lucide-react';
import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { referenceUrl, type NoteComment } from '@ragdoc/contracts';
import { patchJson, postJson, requestJson } from '../../api/http.ts';
import { settleChanges } from './live.ts';
import styles from './Comments.module.css';

const readers = new WeakMap<Editor, string>();
const triggers = new WeakMap<Editor, (id?: string) => void>();
const marks = new PluginKey<{ ids: Set<string>; decorations: DecorationSet }>('comments');
const EMPTY_BLOCK_TEXT = '无文字内容块';

function specialBlockLabel(node: PMNode): string {
  let label = '';
  const inspect = (item: PMNode) => {
    if (label) return;
    if (item.type.name === 'inlineBoard') {
      label = String(item.attrs.title ?? item.attrs.name ?? '').trim() || '【画板】';
    } else if (item.type.name === 'pageReference') {
      const url = referenceUrl(String(item.attrs.targetId ?? ''));
      label = url ? url.href : '【链接】';
    }
  };
  inspect(node);
  if (!label) node.descendants(child => { inspect(child); return !label; });
  return label;
}

function blockQuote(node: PMNode): string {
  const text = node.textContent.trim().slice(0, 100);
  return text || specialBlockLabel(node) || EMPTY_BLOCK_TEXT;
}
export const commentMarks = Extension.create({
  name: 'commentMarks',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: marks,
      state: {
        init: () => ({ ids: new Set<string>(), decorations: DecorationSet.empty }),
        apply(tr, last) {
          const next = tr.getMeta(marks) as Set<string> | undefined;
          if (!next && (!tr.docChanged || !last.ids.size)) return last;
          const ids = next ?? last.ids;
          const items: Decoration[] = [];
          if (ids.size) tr.doc.descendants((node, pos) => {
            if (ids.has(node.attrs.blockId))
              items.push(Decoration.node(pos, pos + node.nodeSize, { class: styles.marked! }));
          });
          return { ids, decorations: DecorationSet.create(tr.doc, items) };
        },
      },
      props: {
        decorations: state => marks.getState(state)?.decorations,
        handleDOMEvents: {
          click: (_, event) => {
            const block = (event.target as HTMLElement).closest<HTMLElement>('[data-block-id]');
            if (block?.dataset.blockId) readers.set(this.editor, block.dataset.blockId);
            return false;
          },
        },
      },
    })];
  },
});

function selectedBlock(editor: Editor): string | undefined {
  if (!editor.isEditable && readers.has(editor)) return readers.get(editor);
  const selection = editor.state.selection;
  if (selection instanceof NodeSelection && selection.node.attrs.blockId) return selection.node.attrs.blockId;
  const pos = selection.$from;
  for (let i = pos.depth; i > 0; i--) if (pos.node(i).attrs.blockId) return pos.node(i).attrs.blockId;
}

export function commentOn(editor: Editor, id = selectedBlock(editor)) {
  triggers.get(editor)?.(id);
}

function locate(editor: Editor, id: string) {
  let element: HTMLElement | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (node.attrs.blockId === id) {
      const dom = editor.view.nodeDOM(pos);
      if (dom instanceof HTMLElement) element = dom;
    }
    return !element;
  });
  return element;
}

export function Entry({ item, editable, onSave, onReply }: {
  item: NoteComment;
  editable?: boolean;
  onReply?: () => void;
  onSave?: (body: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(item.body);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (!editing) setDraft(item.body); }, [item.body, editing]);
  async function save() {
    const text = draft.trim();
    if (!text) { setError('批注内容不能为空'); return; }
    if (!onSave) return;
    setSaving(true);
    setError('');
    try {
      await onSave(text);
      setEditing(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存失败');
    } finally { setSaving(false); }
  }
  return <>
    <Group justify="space-between" gap="xs">
      <Text fw={600} size="sm" truncate>{item.author}</Text>
      <Text size="xs" c="dimmed">{new Date(item.createdAt).toLocaleString('zh-CN')}</Text>
    </Group>
    {editing ? <>
      <Textarea aria-label="编辑批注" autosize minRows={2} maxRows={8} maxLength={2000}
        value={draft} onChange={event => setDraft(event.currentTarget.value)} />
      {error && <Text c="red" size="xs">{error}</Text>}
      <Group justify="flex-end" gap={6}>
        <Button size="compact-xs" variant="subtle" disabled={saving}
          onClick={() => { setEditing(false); setDraft(item.body); setError(''); }}>取消</Button>
        <Button size="compact-xs" loading={saving} disabled={!draft.trim()} onClick={() => void save()}>保存</Button>
      </Group>
    </> : <>
      <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{item.body.split(/(\[[^\]\n]{1,80}\]\(\/api\/media\/[\da-f-]{36}\))/gi).map((part,i)=>{
        const match=/^\[([^\]\n]+)\]\((\/api\/media\/[\da-f-]{36})\)$/i.exec(part);
        return match ? <a key={i} href={match[2]} target="_blank" rel="noopener">{match[1]}</a> : part;
      })}</Text>
      {(onReply || (editable && onSave)) && (
        <Group justify="flex-end" gap={6}>
          {editable && onSave && <Button className={styles.action} size="compact-sm" variant="subtle" leftSection={<PencilLine size={14} />}
            onClick={() => { setDraft(item.body); setError(''); setEditing(true); }}>编辑</Button>}
          {onReply && <Button className={styles.action} size="compact-sm" variant="subtle"
            leftSection={<Reply size={15} />} onClick={onReply}>回复</Button>}
        </Group>
      )}
    </>}
  </>;
}

export function Comments({ editor, noteId, source, showSource }: {
  editor: Editor; noteId: string; source?: boolean; showSource?: () => void;
}) {
  const url = '/api/notes/' + noteId + '/comments';
  const [opened, setOpen] = useState(false);
  const [total, setTotal] = useState(0);
  const [items, setItems] = useState<NoteComment[]>([]);
  const [target, setTarget] = useState<string>();
  const [scope, setScope] = useState('整篇文章');
  const [reply, setReply] = useState<NoteComment>();
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, refreshNow] = useState(0);
  const [resolved, setResolved] = useState(false);
  const [blocks, setBlocks] = useState(new Map<string,string>());
  function open(id?: string) {
    setTarget(id);
    setScope(id ? '当前块' : '整篇文章');
    setResolved(false);
    setReply(undefined);
    setOpen(true);
  }
  useEffect(() => {
    const updated = (e: Event) => {
      if ((e as CustomEvent<string>).detail === noteId) refreshNow(n => n + 1);
    };
    triggers.set(editor, open);
    window.addEventListener('ragdoc:comments', updated);
    return () => {
      triggers.delete(editor);
      window.removeEventListener('ragdoc:comments', updated);
    };
  }, [editor, noteId]);

  useEffect(() => {
    if (!opened) return;
    function index() {
      const result = new Map<string,string>();
      editor.state.doc.descendants(node => {
        if (node.attrs.blockId) result.set(node.attrs.blockId, blockQuote(node));
      });
      setBlocks(result);
    }
    index();
    editor.on('update', index);
    return () => { editor.off('update', index); };
  }, [editor, opened]);

  useEffect(() => {
    let active = true;
    async function load() {
      const data = await requestJson<{ items?: NoteComment[]; blocks?: (string | null)[] }>(url + (opened ? '' : '?summary'));
      if (!active || editor.isDestroyed) return;
      if (data.items) setItems(data.items);
      const ids = data.blocks ?? data.items!.filter(t => !t.parentId && !t.resolved).map(t => t.blockId);
      setTotal(ids.length);
      editor.view.dispatch(editor.state.tr.setMeta(marks, new Set(ids.filter(Boolean))));
      setError('');
    }
    void load().catch(() => { if (active) setError('读取批注失败，请检查网络后重试'); });
    return () => { active = false; };
  }, [editor, url, opened, refresh]);

  async function submit(thread?: NoteComment) {
    if (busy) return;
    setBusy(true);
    try {
      const blockId = !reply && scope === '当前块' ? target : undefined;
      if (!thread && blockId && !await settleChanges()) throw new Error('请等待内容块保存后再发表批注');
      await postJson(url, thread ? { thread: thread.id, resolved: !thread.resolved } :
        { body, blockId, parentId: reply?.id });
      if (!thread) { setBody(''); setReply(undefined); setResolved(false); }
      if (thread?.id === reply?.id) setReply(undefined);
      refreshNow(n => n + 1);
    } catch (err) { setError(err instanceof Error ? err.message : '发表失败'); }
    finally { setBusy(false); }
  }
  async function edit(item: NoteComment, body: string) {
    await patchJson(url, { commentId: item.id, body });
    refreshNow(n => n + 1);
  }
  function jump(id: string) {
    showSource?.();
    setOpen(false);
    requestAnimationFrame(() => {
      const element = locate(editor, id);
      element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      element?.animate([{ backgroundColor: '#ffca4480' }, { backgroundColor: 'transparent' }], 2200);
    });
  }

  const replies = new Map<string, NoteComment[]>();
  for (const item of items) if (item.parentId) {
    if (!replies.has(item.parentId)) replies.set(item.parentId, []);
    replies.get(item.parentId)!.push(item);
  }
  const roots = items.filter(t => !t.parentId && t.resolved === resolved &&
    (scope !== '当前块' || t.blockId === target)).reverse();
  return <>
    <Portal target="#comments">
      <Indicator disabled={!total} label={total} size={15} offset={3}>
        <ActionIcon aria-label="批注" title="文章与内容块批注" color="gray" variant="subtle"
          onClick={() => {
            open();
            setTarget(source === false ? undefined : selectedBlock(editor));
          }}><MessageSquare size={18} /></ActionIcon>
      </Indicator>
    </Portal>
    <Drawer opened={opened} onClose={() => setOpen(false)} position="right" title="批注" size="md" returnFocus={false}>
      <Stack gap="sm">
        <SegmentedControl value={scope} onChange={v => { setScope(v); setReply(undefined); }}
          data={[{ value:'整篇文章', label:'整篇文章' }, { value:'当前块', label:'当前块', disabled: !target }]} />
        {source === false && <Text size="xs" c="dimmed">切换到编辑视图可批注 Markdown 源码段落。</Text>}
        {scope === '当前块' && target && <Text className={styles.quote}>{blocks.get(target) ?? '原内容块已删除'}</Text>}
        {reply && <Group justify="space-between"><Text size="sm">回复 {reply.author}</Text>
          <Button size="compact-xs" variant="subtle" onClick={() => setReply(undefined)}>取消回复</Button></Group>}
        <Textarea aria-label="批注内容" placeholder={reply ? '写下回复' : scope === '当前块' ? '批注当前内容块' : '评论整篇文章'}
          autosize minRows={3} maxRows={7} maxLength={2000} value={body} onChange={e => setBody(e.currentTarget.value)} />
        <Group justify="space-between">
          <Button variant="subtle" size="compact-sm" onClick={() => { setResolved(!resolved); setReply(undefined); }}>
            {resolved ? '返回未解决' : '查看已解决'}
          </Button>
          <Button size="xs" loading={busy} disabled={!body.trim() || (scope === '当前块' && !blocks.has(target!) && !reply)}
            onClick={() => submit()}>{reply ? '发送回复' : '发表批注'}</Button>
        </Group>
        {error && <Text c="red" size="sm">{error}</Text>}
        {!roots.length && !error && <Text size="sm" c="dimmed">{resolved ? '暂无已解决的批注' : '暂无未解决的批注'}</Text>}
        {roots.map(t => (
          <Paper key={t.id} withBorder radius="md" p="sm">
            <Stack gap={6}>
              {t.blockId ? <>
                <Text className={styles.quote} lineClamp={2}>
                  {t.excerpt && t.excerpt !== EMPTY_BLOCK_TEXT ? t.excerpt : blocks.get(t.blockId) || t.excerpt}
                </Text>
                {blocks.has(t.blockId)
                  ? <Button size="compact-xs" variant="subtle" w="fit-content" onClick={() => jump(t.blockId!)}>定位原文</Button>
                  : <Text size="xs" c="dimmed">原内容块已删除</Text>}
              </> : <Badge color="gray" variant="light">整篇文章</Badge>}
              <Entry item={t} editable={t.mine || t.canResolve} onSave={body => edit(t, body)} />
              {replies.get(t.id)?.map(child => <div className={styles.reply} key={child.id}>
                <Entry item={child} editable={child.mine || child.canResolve} onSave={body => edit(child, body)} />
              </div>)}
              <Group justify="flex-end" gap={6}>
                {!resolved && <Button className={styles.action} size="compact-sm" variant="subtle" leftSection={<Reply size={15} />} onClick={() => setReply(t)}>回复</Button>}
                {t.canResolve && <Button size="compact-xs" variant="light" disabled={busy}
                  onClick={() => submit(t)}>{resolved ? '重新打开' : '解决'}</Button>}
              </Group>
            </Stack>
          </Paper>
        ))}
      </Stack>
    </Drawer>
  </>;
}
