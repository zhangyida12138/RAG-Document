import { useEffect, useMemo, useState } from 'react';
import { Alert, Button, Group, Loader, ScrollArea, SegmentedControl, Select, Stack, Text, TextInput } from '@mantine/core';
import type { Editor } from '@tiptap/core';
import { DOMSerializer } from '@tiptap/pm/model';
import { MARKDOWN_PREFIX, type VersionEntry, type VersionPreview } from '@ragdoc/contracts';
import { postJson, requestJson } from '../../api/http.ts';
import { readDocument } from './documentFormat.ts';
import { settleChanges } from './live.ts';
import { versionDiff } from './versionDiff.ts';
import styles from './SharedHistory.module.css';

const date = (ms: number) => new Date(ms).toLocaleString('zh-CN', { hour12: false });
const errorText = (err: unknown) => err instanceof Error ? err.message : '读取历史失败';
const sides = { before: '修改前', after: '修改后' } as const;

function content(editor: Editor, raw: string) {
  if (raw.startsWith(MARKDOWN_PREFIX)) return { text: raw.slice(MARKDOWN_PREFIX.length) };
  const node = readDocument(editor.schema, raw);
  return { node, text: node.textBetween(0, node.content.size, '\n', child =>
    child.attrs.name || child.attrs.alt || ({ inlineBoard: '〔画板〕', image: '〔图片〕',
      pageReference: '〔页面引用〕', hardBreak: '\n' } as Record<string, string>)[child.type.name] || '〔嵌入内容〕') };
}

function Comparison({ editor, pair }: { editor: Editor; pair: VersionPreview }) {
  const [view, setView] = useState('差异');
  const { before, after, changes } = useMemo(() => {
    const before = content(editor, pair.before), after = content(editor, pair.after);
    return { before, after, changes: before.text === after.text ? [] : versionDiff(before.text, after.text) };
  }, [editor, pair]);
  const selected = view === '修改前' ? before : after;
  return (
    <>
      <SegmentedControl size="xs" value={view} onChange={setView} data={['差异', '修改前', '修改后']} />
      <ScrollArea.Autosize mah="42vh" key={view}>
        {view === '差异' ? (
          <div className={styles.diff}>
            {before.text === after.text ? '文字未变化，请切换到修改前后查看格式或嵌入内容。' :
              changes.map(({ kind, text }, i) => kind === 'add' ? <ins key={i}>{text}</ins>
                : kind === 'remove' ? <del key={i}>{text}</del> : text)}
          </div>
        ) : selected.node ? (
          <div className={styles.preview} ref={el => {
            if (el && selected.node) el.replaceChildren(
              DOMSerializer.fromSchema(editor.schema).serializeFragment(selected.node.content));
          }} />
        ) : <div className={styles.diff}>{selected.text || '（空白正文）'}</div>}
      </ScrollArea.Autosize>
    </>
  );
}

export function SharedHistory({ editor, noteId, writable, close }: {
  editor: Editor; noteId: string; writable: boolean; close: () => void;
}) {
  const url = '/api/notes/' + noteId + '/versions';
  const [entries, setEntries] = useState<VersionEntry[]>();
  const [author, setAuthor] = useState<string | null>(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [selected, setSelected] = useState<VersionEntry>();
  const [pair, setPair] = useState<VersionPreview>();
  const [side, setSide] = useState<keyof typeof sides>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    setError('');
    if (selected) {
      setPair(undefined);
      void requestJson<VersionPreview>(url + '?seq=' + selected.seq)
        .then(value => { if (alive) setPair(value); })
        .catch(err => { if (alive) setError(errorText(err)); });
    } else {
      setEntries(undefined);
      void requestJson<{ entries: VersionEntry[] }>(url)
        .then(value => { if (alive) setEntries(value.entries); })
        .catch(err => { if (alive) setError(errorText(err)); });
    }
    return () => { alive = false; };
  }, [url, selected, reload]);

  async function restore() {
    if (!writable || !selected || !pair || !side || busy || !editor.isEditable) return;
    setBusy(true);
    try {
      if (!await settleChanges()) throw new Error('还有未保存的编辑，请联网保存后再恢复');
      if (editor.isDestroyed || !editor.isEditable) return;
      await postJson(url, { seq: selected.seq, side, revision: pair.revision });
      close();
    } catch (err) {
      setSide(undefined);
      setError(errorText(err));
    } finally { setBusy(false); }
  }

  const authors = new Map<string, string>();
  for (const item of entries ?? []) if (!authors.has(item.authorId)) authors.set(item.authorId, item.author);
  const filtered = entries?.filter(item => (!author || item.authorId === author)
    && (!start || item.time >= new Date(start + 'T00:00:00').getTime())
    && (!end || item.time <= new Date(end + 'T23:59:59.999').getTime()));
  return (
    <Stack gap="sm">
      {error && <Alert color="orange">{error} <Button size="compact-xs" variant="subtle"
        onClick={() => setReload(n => n + 1)}>重新加载</Button></Alert>}
      {selected ? (
        <>
          <Group justify="space-between">
            <Button variant="subtle" size="compact-sm" disabled={busy}
              onClick={() => { setSelected(undefined); setPair(undefined); setSide(undefined); }}>返回版本列表</Button>
            <Text size="sm">V{selected.seq} · {selected.author} · {date(selected.time)}</Text>
          </Group>
          {pair ? (
            <>
              <Comparison editor={editor} pair={pair} />
              {writable && !error && (side ? (
                <Alert color="orange">
                  将整篇正文恢复到 {selected.author} 在 {date(selected.time)} {sides[side]}的状态。
                  此后的正文修改将被替换，恢复会生成新版本并同步给所有人。
                  <Group mt="sm">
                    <Button size="xs" disabled={busy} variant="default" onClick={() => setSide(undefined)}>取消</Button>
                    <Button size="xs" loading={busy} onClick={restore}>确认恢复</Button>
                  </Group>
                </Alert>
              ) : (
                <Group justify="flex-end">
                  <Button size="xs" variant="light" onClick={() => setSide('before')}>恢复到修改前</Button>
                  <Button size="xs" onClick={() => setSide('after')}>恢复到修改后</Button>
                </Group>
              ))}
            </>
          ) : !error && <Loader size="sm" />}
        </>
      ) : (
        <>
          <Group justify="space-between">
            <Text size="sm" c="dimmed">最近 100 次已保存的正文变更，所有协作者可查看。</Text>
            <Button size="compact-xs" variant="subtle" onClick={() => setReload(n => n + 1)}>刷新</Button>
          </Group>
          <div className={styles.filters}>
            <Select size="xs" label="修改人" placeholder="所有人" clearable searchable value={author}
              onChange={setAuthor} data={Array.from(authors, ([value, label]) => ({ value, label }))} />
            <TextInput size="xs" label="开始日期" type="date" value={start} onChange={e => setStart(e.currentTarget.value)} />
            <TextInput size="xs" label="结束日期" type="date" value={end} onChange={e => setEnd(e.currentTarget.value)} />
          </div>
          {!entries && !error && <Loader size="sm" />}
          {filtered && !filtered.length && <Text size="sm">{entries?.length ? '没有符合条件的版本' : '暂无协作版本'}</Text>}
          <ScrollArea.Autosize mah="45vh">
            {filtered?.map(item => (
              <button type="button" className={styles.row} key={item.seq} onClick={() => setSelected(item)}>
                <strong>V{item.seq}</strong>
                <span>{item.author}{item.restoredFrom !== null && ' · 恢复自 V' + item.restoredFrom}</span>
                <time>{date(item.time)}</time>
              </button>
            ))}
          </ScrollArea.Autosize>
        </>
      )}
    </Stack>
  );
}
