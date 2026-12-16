import { SharedHistory } from './SharedHistory.tsx';
import { useLayoutEffect, useState } from 'react';
import type { Editor, EditorEvents } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { SegmentedControl, ActionIcon, Alert, Button, Group, Modal, Portal, ScrollArea, Stack, Text } from '@mantine/core';
import { History } from 'lucide-react';
import { useSession } from '../auth/session.tsx';
import { append, blockHistory, fingerprint, limit, paths, readEdits, replay, type Edit } from './editHistory.ts';

type Review = { base: Node; edits: Edit[]; available: number; forward: boolean };

export function EditHistory({ editor, noteId, markdown = false, readOnly, shared }: {
  editor: Editor; noteId: string; markdown?: boolean; readOnly?: boolean; shared: boolean;
}) {
  const { state } = useSession();
  const scope = state.status === 'authenticated' && noteId
    ? [state.user.id, noteId, markdown ? 'md' : 'doc'].join(':') : '';
  const [tab, setTab] = useState('本地操作');
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<Review>();
  const [preview, setPreview] = useState<{ count: number; text: string }>();
  const [problem, setProblem] = useState('');

  useLayoutEffect(() => {
    if (!scope || readOnly) return;
    let alive = true;
    function fail() { if (alive) setFailed(true); }
    try { void append(scope).catch(fail); } catch { fail(); }
    const blocks = blockHistory(editor.state);
    function capture(event: EditorEvents['transaction']) {
      if (!editor.isEditable || editor.isDestroyed) return;
      try {
        const edit = blocks.capture(scope, event);
        if (edit) void append(scope, edit).catch(fail);
      } catch { fail(); }
    }
    editor.on('beforeTransaction', blocks.before);
    editor.on('blur', blocks.reset);
    window.addEventListener('offline', blocks.reset);
    editor.on('transaction', capture);
    return () => {
      alive = false;
      editor.off('beforeTransaction', blocks.before);
      editor.off('blur', blocks.reset);
      window.removeEventListener('offline', blocks.reset);
      editor.off('transaction', capture);
    };
  }, [editor, scope, readOnly]);

  async function show(local = false) {
    setPreview(undefined);
    setReview(undefined);
    setProblem('');
    setOpen(true);
    if (readOnly || (!local && tab === '协作版本')) return;
    try {
      const edits = await readEdits(scope);
      if (editor.isDestroyed) return;
      const base = editor.state.doc;
      const { rollback, recover } = paths(fingerprint(base), edits);
      setReview(recover.length
        ? { base, edits: recover, available: recover.length, forward: true }
        : { base, edits, available: rollback.length, forward: false });
    } catch { setFailed(true); }
  }

  function apply(count: number, commit: boolean) {
    if (!review || editor.isDestroyed || !editor.isEditable) return;
    if (!review.base.eq(editor.state.doc)) {
      setProblem('正文已经变化，请重新打开修改历史。');
      return;
    }
    try {
      const tr = replay(editor.state, review.edits.slice(0, count), review.forward);
      if (commit) {
        editor.view.dispatch(tr);
        setOpen(false);
      } else {
        setPreview({
          count,
          text: tr.doc.textBetween(0, tr.doc.content.size, '\n', node =>
            node.attrs.name || node.attrs.alt || (node.type.name === 'inlineBoard' ? '〔画板〕' : '〔嵌入内容〕')),
        });
      }
    } catch {
      setProblem('无法安全回放这段历史，正文未更改。');
    }
  }

  if (!scope || (readOnly && !shared)) return null;
  return (
    <>
      <Portal target="#edit-history">
        <ActionIcon variant="subtle" color={failed ? 'orange' : 'gray'} aria-label="修改历史"
          title={failed ? '本地修改历史缓存异常' : '修改历史'} onClick={() => void show()}>
          <History size={18} />
        </ActionIcon>
      </Portal>
      <Modal opened={open} onClose={() => setOpen(false)} title="修改历史" size="lg" centered>
        {shared && !readOnly && <SegmentedControl fullWidth mb="sm" data={['本地操作', '协作版本']} value={tab}
          onChange={value => { setTab(value); if (value === '本地操作') void show(true); }} />}
        {shared && (readOnly || tab === '协作版本') ? (
          <SharedHistory editor={editor} noteId={noteId} writable={!readOnly} close={() => setOpen(false)} />
        ) : (
        <Stack gap="sm">
          <Text size="sm" c="dimmed">同一内容块的连续输入合并为一条，本浏览器保留最近 {limit} 条记录。恢复后将同步到当前文档。</Text>
          {failed && <Alert color="orange">本地缓存不可用或记录不完整，请检查浏览器存储空间和权限。</Alert>}
          {problem && <Alert color="orange">{problem}</Alert>}
          {review?.forward && <Alert>当前正文与本地历史的较早状态一致。可预览并重新应用后续操作。</Alert>}
          {review && !review.edits.length && <Text size="sm">暂无本地修改记录</Text>}
          {review && review.available < review.edits.length &&
            <Text size="sm" c="orange">部分记录与当前正文不连续，已禁用对应的恢复操作，避免覆盖其他修改。</Text>}
          {review && !preview && (
            <ScrollArea.Autosize mah="50vh">
              <Stack gap={4}>
                {review.edits.map((edit, i) => (
                  <Button key={i} variant="subtle" color="gray" justify="space-between"
                    disabled={i >= review.available || !!problem}
                    rightSection={new Date(edit.time).toLocaleString('zh-CN')}
                    onClick={() => apply(i + 1, false)}>
                    {review.forward ? '重放' : '回退'} {i + 1} 步 · {edit.label}
                  </Button>
                ))}
              </Stack>
            </ScrollArea.Autosize>
          )}
          {preview && (
            <>
              <Text size="sm" fw={600}>{review?.forward ? '重放' : '回退'} {preview.count} 步后的正文预览</Text>
              <ScrollArea.Autosize mah="45vh">
                <Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                  {preview.text || '（空白正文）'}
                </Text>
              </ScrollArea.Autosize>
              <Group justify="space-between">
                <Button variant="default" onClick={() => setPreview(undefined)}>返回记录</Button>
                <Button disabled={!!problem} onClick={() => apply(preview.count, true)}>确认恢复</Button>
              </Group>
            </>
          )}
        </Stack>
        )}
      </Modal>
    </>
  );
}
