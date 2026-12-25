import { useEffect, useState } from 'react';
import { Button, Checkbox, Group, Text } from '@mantine/core';
import { postJson } from '../api/http.ts';
import { message } from '../components/message.tsx';

type Row = { id: string; name: string; received?: boolean };
type Mode = 'admin' | 'library' | 'filed';

export function useArticleBatch(rows: Row[], scope: string, mode: Mode, canDelete: boolean, reload: () => void) {
  const [ids, select] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => select([]), [scope]);
  const checked = new Set(ids);
  const selected = rows.filter(row => checked.has(row.id));
  const count = selected.length;
  const shared = selected.some(row => row.received);
  const admin = mode === 'admin';
  const filing = mode === 'library';

  async function run(remove: boolean) {
    if (!count || busy || (remove && (!canDelete || shared))) return;
    const action = remove ? '移入回收站' : filing ? '归档' : '取消归档';
    if (!window.confirm(`确认将选中的 ${count} 篇文章${action}？` +
      (remove ? '可从回收站恢复。' : filing ? '仅影响自己的列表，并取消置顶。' : ''))) return;
    setBusy(true);
    const failed: string[] = [];
    let reason = '';
    // Reuse the single-article permission checks and keep retries limited to failed rows.
    for (const { id } of selected) {
      try {
        if (admin) await postJson('/api/admin', { op: 'archive', id });
        else if (remove) await postJson('/api/notes/' + id + '/members', { operation: 'archive' });
        else await postJson('/api/library', { id, organization: filing ? 'filed' : 'normal' });
      } catch (error) {
        failed.push(id);
        reason ||= (error as Error).message;
      }
    }
    select(failed);
    setBusy(false);
    reload();
    const channel = new BroadcastChannel('ragdoc.library');
    channel.postMessage('refresh');
    channel.close();
    if (failed.length) message.error(`${failed.length} 篇操作失败，${reason}`);
    else message.success(`已将 ${count} 篇文章${action}`);
  }

  return {
    busy,
    checkbox: (row: Row) => (
      <Checkbox aria-label={'选择 · ' + row.name} disabled={busy} checked={checked.has(row.id)}
        onChange={() => select(checked.has(row.id) ? ids.filter(id => id !== row.id) : [...ids, row.id])}/>
    ),
    toolbar: !!rows.length && (
      <Group px="md" py="xs" gap="sm">
        <Checkbox label={admin ? '全选本页可删除文章' : '全选当前列表文章'} disabled={busy}
          checked={count === rows.length} indeterminate={count > 0 && count < rows.length}
          onChange={e => select(e.currentTarget.checked ? rows.map(row => row.id) : [])}/>
        {!!count && <>
          <Text size="sm">已选 {count} 篇</Text>
          {!admin && <Button size="xs" variant="light" disabled={busy} onClick={() => run(false)}>
            {filing ? '批量归档' : '批量取消归档'}
          </Button>}
          {canDelete && <Button size="xs" variant="light" color="red" disabled={busy || shared}
            onClick={() => run(true)}>批量删除</Button>}
          {canDelete && shared && <Text size="xs" c="dimmed">取消勾选他人分享的文章后可删除</Text>}
        </>}
      </Group>
    ),
  };
}
