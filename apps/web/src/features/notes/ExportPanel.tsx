import type { Format } from './archives.ts';
import { useState } from 'react';
import { Alert, NativeSelect, Button, Checkbox, Group, Stack, Text, TextInput } from '@mantine/core';
import type { UseDocumentResult } from './useDocument.ts';
import { settleChanges } from './live.ts';

export function ExportPanel({ doc }: { doc: UseDocumentResult }) {
  const notes = doc.notes.filter((n) => !n.board && !n.folder);
  const board = doc.notes.find((n) => n.id === doc.activeId && n.board);
  const [ids, setIds] = useState(() => notes.filter((n) => n.id === doc.activeId).map((n) => n.id));
  const [format, setFormat] = useState<Format>('auto');
  const kind = format === 'auto' ? (ids.length > 1 ? 'zip' : 'md') : format;
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const visible = notes.filter((n) =>
    ((n.name ?? '') + ' ' + n.title).toLowerCase().includes(query.trim().toLowerCase()),
  );
  const count = visible.filter((n) => ids.includes(n.id)).length;
  const byId = new Map(doc.notes.map((n) => [n.id, n]));
  function path(note: (typeof notes)[number]) {
    const names = [note.name ?? note.title];
    let parent = note.parentId;
    while (parent && names.length < 10) {
      const item = byId.get(parent);
      if (!item) break;
      names.unshift(item.name ?? item.title);
      parent = item.parentId;
    }
    return names.join(' / ');
  }
  async function download() {
    setBusy(true);
    setError('');
    try {
      if (!(await doc.saveNow()) || !(await settleChanges())) throw Error('仍有内容未保存，请稍后重试');
      const { downloadDocuments } = await import('./markdown.ts');
      await downloadDocuments(ids, format);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack gap="md">
      {board && (
        <Button
          variant="light"
          onClick={() => {
            const canvas = document.querySelector<HTMLCanvasElement>('canvas[aria-label="协作画板"]');
            if (!canvas) {
              setError('画板尚未就绪');
              return;
            }
            const a = document.createElement('a');
            a.href = canvas.toDataURL();
            a.download = (board.name ?? board.title) + '.png';
            a.click();
          }}
        >
          导出当前画板视口 · PNG
        </Button>
      )}
      {notes.length > 0 ? (
        <>
          <TextInput
            aria-label="搜索文档"
            placeholder="搜索文档"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Group justify="space-between">
            <Checkbox
              label={query ? '全选搜索结果' : '全选当前知识库'}
              checked={count > 0 && count === visible.length}
              indeterminate={count > 0 && count < visible.length}
              disabled={!visible.length || busy}
              onChange={(e) =>
                setIds(
                  e.target.checked
                    ? [...new Set([...ids, ...visible.map((n) => n.id)])]
                    : ids.filter((id) => !visible.some((n) => n.id === id)),
                )
              }
            />
            <Text size="xs" c="dimmed">
              已选 {ids.length} 篇
            </Text>
          </Group>
          <Stack gap="sm" style={{ overflowY: 'auto', maxHeight: '38dvh', padding: 3 }}>
            {visible.map((n) => (
              <Checkbox
                key={n.id}
                label={path(n)}
                disabled={busy}
                checked={ids.includes(n.id)}
                onChange={(e) => setIds(e.target.checked ? [...ids, n.id] : ids.filter((id) => id !== n.id))}
              />
            ))}
            {!visible.length && (
              <Text size="sm" c="dimmed">
                未找到文档
              </Text>
            )}
          </Stack>
          <NativeSelect
            label="打包格式"
            value={format}
            disabled={busy}
            onChange={(e) => setFormat(e.currentTarget.value as Format)}
            data={[
              { value: 'auto', label: '自动 · 单篇 Markdown，多篇 ZIP' },
              { value: 'zip', label: 'ZIP · 压缩包' },
              { value: 'tar.gz', label: 'TAR.GZ · 压缩包' },
              { value: 'tar', label: 'TAR · 仅打包，不压缩' },
              { value: 'md', label: 'Markdown · 单个文件，免解压' },
            ]}
            description={
              kind === 'md' && ids.length > 1
                ? '按勾选顺序合并，文档之间用分隔线区分。'
                : kind === 'md'
                  ? '直接下载 .md 文件。'
                  : '每篇文档保留为独立的 .md 文件。'
            }
          />
          <Button disabled={!ids.length} loading={busy} onClick={download}>
            {kind === 'md' ? '导出 Markdown' : '导出 ' + kind.toUpperCase()}
          </Button>
        </>
      ) : (
        !board && <Text c="dimmed">暂无可导出的文档</Text>
      )}
      {error && <Alert color="red">{error}</Alert>}
    </Stack>
  );
}
