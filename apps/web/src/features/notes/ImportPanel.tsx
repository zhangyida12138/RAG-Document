import { message } from '../../components/message.tsx';
import { useEffect, useState } from 'react';
import { Alert, Button, FileButton, Progress, Stack, Text, TextInput } from '@mantine/core';
import { postJson } from '../../api/http.ts';
import { createNote } from './api.ts';
import type { UseDocumentResult } from './useDocument.ts';
import type { parseFile } from './markdown.ts';

type Parsed = Awaited<ReturnType<typeof parseFile>>;
type Row = { images?: Map<string, File>; name: string; file?: File; error?: string };
type Entry = { name: string; data?: string; error?: string };
function reportFailures(rows: Row[]) {
  const failed = rows.filter(row => row.error);
  const first = failed[0];
  if (first) message.error((failed.length > 1 ? failed.length + ' 个文件未导入。' : '') + first.name + ' · ' + first.error);
}
async function unpack(file: File, admin: boolean): Promise<Row[]> {
  const kind = file.name.toLowerCase().endsWith('.zip')
    ? 'zip'
    : file.name.toLowerCase().endsWith('.tar')
      ? 'tar'
      : 'tar.gz';
  const streaming = admin && kind === 'zip';
  if (!streaming && file.size > 20 * 1024 * 1024) throw Error('压缩包不能超过 20 MiB');
  const images = new Map<string, File>();
  const rows: Row[] = [];
  function add({ name, data, error }: Entry) {
    if (!data) {
      rows.push({ name, error: error || '文件为空' });
      return;
    }
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    const ext = /\.(png|jpe?g|webp)$/i.exec(name)?.[1]?.toLowerCase();
    const type = ext ? 'image/' + (ext === 'jpg' ? 'jpeg' : ext) : '';
    const file = new File([bytes], name.split('/').pop()!, { type });
    if (ext) images.set(name.split('/').filter(p => p && p !== '.').join('/'), file);
    else rows.push({ name, file, images });
  }
  return postJson('/api/import/unpack?format=' + kind + (streaming ? '&stream=1' : ''), file, async response => {
    if (!response.headers.get('content-type')?.includes('application/x-ndjson')) {
      const payload = await response.json() as { files: Entry[] };
      payload.files.forEach(add);
      return rows;
    }
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    let pending = '';
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) throw Error('解包连接中断，请重试');
        const lines = chunk.value.split('\n');
        lines[0] = pending + lines[0];
        pending = lines.pop()!;
        for (const line of lines) {
          const entry = JSON.parse(line);
          if (entry.failure) throw Error(entry.failure);
          if (entry.done) return rows;
          add(entry);
        }
      }
    } finally {
      await reader.cancel();
    }
  });
}
export function ImportPanel({
  admin,
  doc,
  close,
  busy,
  setBusy,
}: {
  admin: boolean;
  doc: UseDocumentResult;
  close: () => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
}) {
  const [single, setSingle] = useState<Parsed>();
  const [rows, setRows] = useState<Row[]>([]);
  const [processed, setProcessed] = useState(0);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
  const failures = rows.filter((r) => r.error);
  const valid = rows.length - failures.length;
  async function choose(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setRows([]);
    setProcessed(0);
    setDone(false);
    setSingle(undefined);
    try {
      if (files.length > 200) throw Error('每次最多选择 200 个文件');
      const archive = files.some((f) => /\.(zip|tar|tar\.gz|tgz)$/i.test(f.name));
      if (archive && files.length !== 1) throw Error('请每次单独选择一个压缩包');
      const first = files[0]!;
      if (archive) {
        const entries = await unpack(first, admin);
        if (!entries.length) throw Error('压缩包中没有可导入的文档');
        setRows(entries);
        reportFailures(entries);
        setDone(entries.every((row) => !!row.error));
        return;
      }
      if (files.length > 1) {
        setRows(files.map((file) => ({ name: file.name, file })));
        return;
      }
      const parsed = await (await import('./markdown.ts')).parseFile(first);
      if (doc.notes.some((n) => (n.name ?? n.title) === parsed.title)) parsed.title += ' (副本)';
      setSingle(parsed);
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function run() {
    setBusy(true);
    const result: Row[] = [];
    const names = new Set(doc.notes.map((n) => n.name ?? n.title));
    try {
      const { parseFile } = await import('./markdown.ts');
      for (const row of rows) {
        let error = row.error;
        if (row.file) {
          try {
            const { title, content } = await parseFile(row.file, row.name, row.images);
            let name = title.trim();
            if (!name || name.length > 200) throw Error('文件名需为 1 至 200 字');
            for (let i = 2; names.has(name); i++) name = title.slice(0, 190) + ' (' + i + ')';
            await createNote({ title: name, content }, true);
            names.add(name);
          } catch (e) {
            error = e instanceof Error ? e.message : '无法导入此文件';
          }
        }
        result.push(error ? { name: row.name, error } : { name: row.name });
        setProcessed(result.length);
        setRows([...result, ...rows.slice(result.length)]);
      }

      setDone(true);
      reportFailures(result);
      doc.reloadList();
    } catch {
      message.error('导入未完成，请刷新列表后检查');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack>
      <Text size="sm">可多选 Word、Markdown、TXT、HTML、CSV、TSV，或选择一个 ZIP、TAR、TAR.GZ 压缩包。</Text>
      <Text size="sm">Markdown 可用相对路径引用包内 PNG、JPEG、WebP 图片（每张最多 12 MiB），例如 ![示例](image/a.png)。图片压缩后计入正文大小。</Text>
      <Text size="xs" c="dimmed">
        {admin ? '管理员 ZIP 不限上传和解包总大小。其他压缩包' : '压缩包'}最大 20 MiB，解包上限 32 MiB。每包最多 200 个文件。Word 最大 10 MiB，其他文档最大 1 MiB。文本请使用
        UTF-8。
      </Text>
      <FileButton
        multiple
        accept=".md,.markdown,.txt,.csv,.tsv,.html,.htm,.docx,.zip,.tar,.tar.gz,.tgz"
        onChange={choose}
      >
        {(props) => (
          <Button {...props} variant="light" disabled={busy}>
            {busy && !single && !rows.length ? '正在读取…' : '选择文件或压缩包'}
          </Button>
        )}
      </FileButton>
      {single && (
        <>
          <TextInput
            label="文档标题"
            disabled={busy}
            value={single.title}
            maxLength={200}
            onChange={(e) => setSingle({ ...single, title: e.target.value })}
          />
          {single.warning && <Alert color="orange">{single.warning}</Alert>}
          <Text size="xs" c="dimmed">
            导入效果预览
          </Text>
          <div className="import-preview" ref={single.preview} inert />
          <style>{`
            .import-preview { overflow:auto; max-height:320px; overflow-wrap:anywhere; white-space:pre-wrap; }
            .import-preview table { border-collapse:collapse; }
            .import-preview td,.import-preview th { border:1px solid var(--mantine-color-default-border); padding:4px 10px; }
            .import-preview p { margin: 0 0 0.4em; min-height:1em; }
            .import-preview th { background:var(--mantine-color-default-hover); }
            .import-preview blockquote { border-left:3px solid #999; padding-left:12px; }
          `}</style>
          <Button
            loading={busy}
            disabled={doc.creating || !single.title.trim() || single.title.length > 200}
            onClick={async () => {
              setBusy(true);
              try {
                if (await doc.createWith(single.title.trim(), single.content, undefined, true)) close();
                else message.error('未能确认导入成功，已保留预览。请检查保存状态和文档列表后再试。');
              } finally {
                setBusy(false);
              }
            }}
          >
            导入为新文档
          </Button>
        </>
      )}
      {rows.length > 0 && (
        <>
          <Alert color={done ? (failures.length ? 'orange' : 'teal') : 'blue'} role="status">
            {done
              ? '共 ' + rows.length + ' 个文件，成功 ' + valid + ' 个，失败 ' + failures.length + ' 个'
              : busy
                ? '正在导入 ' + processed + ' / ' + rows.length
                : '共 ' + rows.length + ' 个文件，待导入 ' + valid + ' 个，跳过 ' + failures.length + ' 个'}
          </Alert>
          {busy && <Progress aria-label="批量导入进度" value={(processed / rows.length) * 100} />}
          {!done && (
            <Text size="xs" c="dimmed">
              逐篇创建到当前空间根目录，重名自动编号。目录层级不会还原，导入时请勿关闭页面。
            </Text>
          )}
          <Stack gap={6} style={{ maxHeight: '30dvh', overflowY: 'auto' }}>
            {(done ? failures : rows).map((r, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 6, minHeight: 26 }}>
                <Text size="sm" truncate title={r.name} style={{ minWidth: 0 }}>{r.name}</Text>
                {r.error
                  ? <Button size="compact-xs" variant="subtle" color="red" style={{ flexShrink: 0 }}
                      onClick={() => message.error(r.name + ' · ' + r.error)}>查看原因</Button>
                  : i < processed
                    ? ' · 已导入'
                    : busy && i === processed
                      ? ' · 正在导入'
                      : ''}
              </div>
            ))}
          </Stack>
          {done ? (
            <Button onClick={close}>完成</Button>
          ) : (
            <Button loading={busy} disabled={!valid} onClick={run}>
              开始批量导入
            </Button>
          )}
        </>
      )}
    </Stack>
  );
}
