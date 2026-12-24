import { useEffect, useRef, useState } from 'react';
import { ActionIcon, Button, FileButton, Group, Menu, Paper, Stack, Text, Textarea } from '@mantine/core';
import { mediaTypes, MEDIA_LIMIT, type NoteComment } from '@ragdoc/contracts';
import { patchJson, postJson, requestJson } from '../../api/http.ts';
import { Entry } from './Comments.tsx';
import { Send, MessageCircle, AtSign, Smile, Paperclip } from 'lucide-react';
import styles from './Comments.module.css';

/**
 * 文章末尾的评论区：只展示全文级批注（blockId 为空、无 parentId 的根批注及其回复），
 * 与块级批注的高亮/抽屉互不影响。发表走同一套评论接口，不带 blockId 即为全文批注。
 */
export function ArticleComments({ noteId, names=[], canAttach=false }: { noteId: string; names?: string[]; canAttach?: boolean }) {
  const url = `/api/notes/${noteId}/comments`;
  const [items, setItems] = useState<NoteComment[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [expanded,expand] = useState(false);
  const [body, setBody] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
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

  const people = [...new Set([...names,...items.map(i=>i.author)])];
  const [attachment,attach]=useState<File | null>(null);
  function insert(value:string) {
    const el=input.current;
    if(!el) return;
    const pos=el.selectionStart;
    const next=body.slice(0,pos)+value+body.slice(el.selectionEnd);
    if(next.length>2000) return;
    setBody(next);
    requestAnimationFrame(()=>{el.focus();el.setSelectionRange(pos+value.length,pos+value.length)});
  }
  async function publish() {
    if (busy) return;
    let text = body.trim();
    if (!text && !attachment) return;
    setBusy(true);
    setError('');
    try {
      if(attachment) {
        if(text.length>1850 || attachment.size>MEDIA_LIMIT) throw Error('附件不超过 25 MB，附带文字最多 1850 字');
        const media=await postJson<{id:string}>('/api/notes/'+noteId+'/media?type='+encodeURIComponent(attachment.type),attachment);
        text+=(text?'\n':'')+'['+attachment.name.replace(/[\[\]\r\n]/g,'').slice(0,80)+'](/api/media/'+media.id+')';
        setBody(text);
        attach(null);
      }
      await postJson(url, replyTo ? { body: text, parentId: replyTo.id } : { body: text });
      setBody('');
      input.current?.blur();
      expand(false);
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
        <div className={styles.composer} data-open={expanded || !!body || !!attachment || !!replyTo || undefined}
          onFocus={()=>expand(true)}
          onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))expand(false)}}>
          <Textarea
            ref={input}
            aria-label="发表评论"
            placeholder={replyTo ? '写下回复…' : '写下你的想法…'}
            variant="unstyled"
            classNames={{ input: styles.message }}
            autosize
            minRows={expanded || body || replyTo ? 2 : 1}
            onKeyDown={e=>{
              if(e.nativeEvent.isComposing)return;
              if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)){e.preventDefault();void publish()}
              if(e.key==='Escape')e.currentTarget.blur()
            }}
            maxRows={8}
            maxLength={2000}
            readOnly={busy}
            value={body}
            onChange={event => setBody(event.currentTarget.value)}
          />
          {attachment && <Button variant="light" size="compact-xs" maw="100%" disabled={busy} onClick={()=>attach(null)}>{attachment.name} ×</Button>}
          {(expanded || body || replyTo || attachment) && <Group justify="space-between" gap={4}>
            <Group gap={2} onMouseDown={e=>e.preventDefault()}>
              <Menu withinPortal={false} position="top-start" shadow="sm">
                <Menu.Target><ActionIcon disabled={busy} aria-label="提及成员" variant="subtle" color="gray"><AtSign size={16}/></ActionIcon></Menu.Target>
                <Menu.Dropdown mah={180} style={{overflowY:'auto'}}>
                  <Menu.Label>在线成员与评论者</Menu.Label>
                  {people.map(n=><Menu.Item key={n} onClick={()=>insert('@'+n+' ')}>{n}</Menu.Item>)}
                  {!people.length && <Menu.Item onClick={()=>insert('@')}>输入昵称</Menu.Item>}
                </Menu.Dropdown>
              </Menu>
              <Menu withinPortal={false} position="top-start" shadow="sm">
                <Menu.Target><ActionIcon disabled={busy} aria-label="插入表情" variant="subtle" color="gray"><Smile size={16}/></ActionIcon></Menu.Target>
                <Menu.Dropdown><Group gap={0}>{['👍','❤️','👏','😄','🎉','💡'].map(v=><Menu.Item w={30} p={4} key={v} onClick={()=>insert(v)}>{v}</Menu.Item>)}</Group></Menu.Dropdown>
              </Menu>
              {canAttach && <FileButton accept={Object.values(mediaTypes).flat().join(',')} onChange={attach}>
                {props=><ActionIcon {...props} disabled={busy} variant="subtle" color="gray" aria-label="添加媒体附件"><Paperclip size={16}/></ActionIcon>}
              </FileButton>}
            </Group>
            <Text size="xs" c="dimmed">{body.length > 0 && `${body.length} / 2000`}</Text>
            <Button size="sm" radius="xl" className={styles.send} leftSection={<Send size={15} aria-hidden />}
              loading={busy} disabled={!body.trim() && !attachment} onClick={() => void publish()}>
              {replyTo ? '发送回复' : '发表评论'}
            </Button>
          </Group>}
        </div>
        {error && <Text c="red" size="sm">{error}</Text>}

        {roots.map(t => (
          <Paper key={t.id} className={styles.thread} radius="md" p="sm">
            <Stack gap={6}>
              <Entry item={t} onReply={() => { setReplyTo(t); input.current?.focus(); }}
                editable={t.mine || t.canResolve} onSave={text => edit(t, text)} />
              {replies.get(t.id)?.map(child => (
                <div key={child.id} style={{ paddingLeft: 12, borderLeft: '2px solid var(--mantine-color-default-border)' }}>
                  <Entry item={child} editable={child.mine || child.canResolve} onSave={text => edit(child, text)} />
                </div>
              ))}
            </Stack>
          </Paper>
        ))}
      </Stack>
    </section>
  );
}
