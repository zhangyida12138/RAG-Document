import { useState } from 'react';
import { Alert, Button, Checkbox, Group, Stack, Text, TextInput } from '@mantine/core';
import type { UseDocumentResult } from './useDocument.ts';
import { settleChanges } from './live.ts';

export function ExportPanel({ doc }: { doc: UseDocumentResult }) {
  const notes = doc.notes.filter((n) => !n.board);
  const board = doc.notes.find((n) => n.id === doc.activeId && n.board);
  const [ids, setIds] = useState(() => notes.filter((n) => n.id === doc.activeId).map((n) => n.id));
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const visible = notes.filter((n) => n.title.toLowerCase().includes(query.trim().toLowerCase()));
  const count = visible.filter((n) => ids.includes(n.id)).length;
  const byId = new Map(notes.map((n) => [n.id, n]));
  function path(note: (typeof notes)[number]) {
    const names = [note.title];
    let parent = note.parentId;
    while (parent && names.length < 10) {
      const item = byId.get(parent);
      if (!item) break;
      names.unshift(item.title);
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
      await downloadDocuments(ids);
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
            a.download = board.title + '.png';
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
          <Button disabled={!ids.length} loading={busy} onClick={download}>
            {ids.length > 1 ? '导出 ZIP' : '导出 Markdown'}
          </Button>
        </>
      ) : (
        !board && <Text c="dimmed">暂无可导出的文档</Text>
      )}
      {error && <Alert color="red">{error}</Alert>}
    </Stack>
  );
}
