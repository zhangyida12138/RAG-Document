import { useEffect, useState } from 'react';
import { Button, Group, Paper, Stack, Text, Textarea } from '@mantine/core';
import type { NoteComment } from '@ragdoc/contracts';
import { patchJson, postJson, requestJson } from '../../api/http.ts';
import { Entry } from './Comments.tsx';
import { ArrowUp, MessageCircle } from 'lucide-react';
import styles from './Comments.module.css';

/**
 * 文章末尾的评论区：只展示全文级批注（blockId 为空、无 parentId 的根批注及其回复），
 * 与块级批注的高亮/抽屉互不影响。发表走同一套评论接口，不带 blockId 即为全文批注。
 */
export function ArticleComments({ noteId }: { noteId: string }) {
  const url = `/api/notes/${noteId}/comments`;
  const [items, setItems] = useState<NoteComment[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [body, setBody] = useState('');
  const [replyTo, setReplyTo] = useState<NoteComment>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    function updated(event: Event) {
      if ((event as CustomEvent<string>).detail === noteId) setTick(n => n + 1);
    }
    window.addEventListener('ragdoc:comments', updated);
    return () => window.removeEventListener('ragdoc:comments', updated);
  }, [noteId]);

  useEffect(() => {
    let active = true;
    requestJson<{ items?: NoteComment[] }>(url)
      .then(data => {
        if (!active) return;
        setItems(data.items ?? []);
        setLoaded(true);
        setError('');
      })
      .catch(() => { if (active) setError('读取评论区失败，请检查网络后重试'); });
    return () => { active = false; };
  }, [url, tick]);

  const replies = new Map<string, NoteComment[]>();
  for (const item of items) {
    if (!item.parentId) continue;
    if (!replies.has(item.parentId)) replies.set(item.parentId, []);
    replies.get(item.parentId)!.push(item);
  }
  const roots = items.filter(t => !t.parentId && !t.blockId).reverse();

  async function publish() {
    if (busy) return;
    const text = body.trim();
    if (!text) return;
    setBusy(true);
    setError('');
    try {
      await postJson(url, replyTo ? { body: text, parentId: replyTo.id } : { body: text });
      setBody('');
      setReplyTo(undefined);
      window.dispatchEvent(new CustomEvent('ragdoc:comments', { detail: noteId }));
    } catch (err) {
      setError(err instanceof Error ? err.message : '发表失败');
    } finally { setBusy(false); }
  }

  async function edit(item: NoteComment, text: string) {
    await patchJson(url, { commentId: item.id, body: text });
    window.dispatchEvent(new CustomEvent('ragdoc:comments', { detail: noteId }));
  }

  return (
    <section aria-label="评论区" className={styles.article}>
      <Stack gap="md" className={`app-glass ${styles.frost}`}>
        <Group gap={8}>
          <MessageCircle size={18} aria-hidden />
          <Text fw={600} size="md">评论区</Text>
          {loaded && roots.length > 0 && <Text size="sm" c="dimmed">{roots.length}</Text>}
        </Group>
        {replyTo && (
          <Group justify="space-between" gap="xs">
            <Text size="sm" c="dimmed">回复 {replyTo.author}</Text>
            <Button size="compact-xs" variant="subtle" onClick={() => setReplyTo(undefined)}>取消回复</Button>
          </Group>
        )}
        <div className={styles.composer}>
          <Textarea
            aria-label="发表评论"
            placeholder={replyTo ? '写下回复…' : '写下你的想法…'}
            variant="unstyled"
            classNames={{ input: styles.message }}
            autosize
            minRows={2}
            maxRows={8}
            maxLength={2000}
            readOnly={busy}
            value={body}
            onChange={event => setBody(event.currentTarget.value)}
          />
          <Group justify="space-between" gap={4}>
            <Text size="xs" c="dimmed">{body.length > 0 && `${body.length} / 2000`}</Text>
            <Button size="sm" radius="xl" className={styles.send} rightSection={<ArrowUp size={16} aria-hidden />}
              loading={busy} disabled={!body.trim()} onClick={() => void publish()}>
              {replyTo ? '发送回复' : '发表评论'}
            </Button>
          </Group>
        </div>
        {error && <Text c="red" size="sm">{error}</Text>}
        {loaded && !roots.length && !error && <Text size="sm" c="dimmed">暂无评论</Text>}
        {roots.map(t => (
          <Paper key={t.id} className={styles.thread} radius="md" p="sm">
            <Stack gap={6}>
              <Entry item={t} editable={t.mine || t.canResolve} onSave={text => edit(t, text)} />
              {replies.get(t.id)?.map(child => (
                <div key={child.id} style={{ paddingLeft: 12, borderLeft: '2px solid var(--mantine-color-default-border)' }}>
                  <Entry item={child} editable={child.mine || child.canResolve} onSave={text => edit(child, text)} />
                </div>
              ))}
              <Group justify="flex-end" gap={6}>
                <Button size="compact-xs" variant="subtle" onClick={() => setReplyTo(t)}>回复</Button>
              </Group>
            </Stack>
          </Paper>
        ))}
      </Stack>
    </section>
  );
}
