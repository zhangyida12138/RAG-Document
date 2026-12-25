import { PageLoading } from '../components/PageLoading.tsx';
import { CollectionPage, EmptyList, ItemIcon } from './CollectionPage.tsx';
import styles from './CollectionPage.module.css';
import { message } from '../components/message.tsx';
import { useEffect, useState } from 'react';
import { Group, Stack, Button, Checkbox, TextInput, Text, Modal, Pagination } from '@mantine/core';
import { Search, RotateCcw } from 'lucide-react';
import { requestJson, postJson } from '../api/http.ts';

type Item = {
  icon?: number | null;
  id: string;
  title: string;
  space: string | null;
  kind: '目录' | '文档' | '画板';
  owned: number;
  archivedAt: string;
};
type Data = { notes: Item[]; canPurge: boolean };
const size = 50;
export default function TrashPage() {
  const [data, setData] = useState<Data>(),
    [query, search] = useState(''),
    [page, setPage] = useState(1);
  const [selected, select] = useState<string[]>([]),
    [confirm, ask] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false),
    [error, fail] = useState(false),
    [notice, notify] = useState('');
  const [retry, reload] = useState(0);
  useEffect(() => {
    let alive = true;
    requestJson<Data>('/api/trash')
      .then((r) => {
        if (alive) setData(r);
      })
      .catch((e) => {
        if (alive) {
          message.error(e.message);
          fail(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [retry]);
  const filtered = (data?.notes ?? []).filter((n) =>
    [n.title, n.space ?? '个人空间', n.kind].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  const pages = Math.ceil(filtered.length / size);
  const current = Math.min(page, pages || 1);
  const rows = filtered.slice((current - 1) * size, current * size);
  const chosen = rows.filter((n) => selected.includes(n.id));
  async function apply(items: Item[], operation: 'restore' | 'purge') {
    if (busy || !items.length) return;
    setBusy(true);
    fail(false);
    notify('');
    try {
      const result = await postJson<Data>('/api/trash', { operation, ids: items.map((n) => n.id) });
      setData(result);
      select([]);
      notify((operation === 'restore' ? '已恢复 ' : '已永久删除 ') + items.length + ' 项');
      const channel = new BroadcastChannel('ragdoc.library');
      channel.postMessage('trash');
      channel.close();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
      ask([]);
    }
  }
  return (
    <CollectionPage section="trash" link="library">
      <div className={styles.toolbar}>
        <Text size="sm" fw={600}>
          {data && (query.trim() ? '匹配 ' + filtered.length : '共 ' + data.notes.length) + ' 项'}
        </Text>
        <TextInput
          className={styles.search}
          aria-label="搜索回收站"
          placeholder="搜索名称、空间或类型"
          leftSection={<Search size={16} />}
          value={query}
          disabled={busy}
          onChange={(e) => {
            search(e.currentTarget.value);
            setPage(1);
            select([]);
            notify('');
          }}
        />
      </div>
      {error && (
        <Button
          size="compact-xs"
          variant="subtle"
          onClick={() => {
            fail(false);
            select([]);
            setData(undefined);
            reload((v) => v + 1);
          }}
        >
          刷新列表
        </Button>
      )}
      {notice && (
        <Text role="status" size="sm" c="teal">
          {notice}
        </Text>
      )}
      {!data && !error && <PageLoading compact />}
      {data &&
        (!rows.length ? (
          <EmptyList trash={!query}>{query ? '没有匹配的项目' : '回收站为空'}</EmptyList>
        ) : (
          <div>
            <Group justify="space-between" gap={6} className={styles.batch}>
              <Checkbox
                disabled={busy}
                label={chosen.length ? '已选 ' + chosen.length + ' 项' : pages > 1 ? '全选本页' : '全选'}
                checked={chosen.length === rows.length}
                indeterminate={chosen.length > 0 && chosen.length < rows.length}
                onChange={(e) => select(e.currentTarget.checked ? rows.map((n) => n.id) : [])}
              />
              <Group gap="xs">
                <Button
                  size="xs"
                  variant="light"
                  leftSection={<RotateCcw size={14} />}
                  disabled={busy || !chosen.length}
                  onClick={() => apply(chosen, 'restore')}
                >
                  批量恢复
                </Button>
                {data.canPurge && rows.some((n) => n.owned) && (
                  <Button
                    size="xs"
                    variant="light"
                    color="red"
                    disabled={busy || !chosen.length || chosen.some((n) => !n.owned)}
                    onClick={() => ask(chosen)}
                  >
                    批量永久删除
                  </Button>
                )}
              </Group>
            </Group>
            {rows.map((n) => {
              return (
                <div key={n.id} className={styles.row} data-selected={selected.includes(n.id)}>
                  <Group gap="sm" wrap="nowrap">
                    <Checkbox
                      disabled={busy}
                      aria-label={'选择 ' + n.title}
                      checked={selected.includes(n.id)}
                      onChange={(e) =>
                        select(
                          e.currentTarget.checked
                            ? [...selected, n.id]
                            : selected.filter((id) => id !== n.id),
                        )
                      }
                    />
                    <ItemIcon icon={n.icon} folder={n.kind === '目录'} board={n.kind === '画板'} />
                    <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
                      <Text truncate title={n.title} fw={500}>
                        {n.title}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {n.kind} · {n.space ?? '个人空间'} ·{' '}
                        {new Date(n.archivedAt).toLocaleString('zh-CN', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                      </Text>
                    </Stack>
                    <Group gap={4} justify="end" className={styles.actions}>
                      <Button
                        size="compact-sm"
                        variant="subtle"
                        disabled={busy}
                        onClick={() => apply([n], 'restore')}
                      >
                        恢复
                      </Button>
                      {data.canPurge && !!n.owned && (
                        <Button
                          size="compact-sm"
                          color="red"
                          variant="subtle"
                          disabled={busy}
                          className={styles.danger}
                          onClick={() => ask([n])}
                        >
                          永久删除
                        </Button>
                      )}
                    </Group>
                  </Group>
                </div>
              );
            })}
          </div>
        ))}
      {pages > 1 && (
        <Pagination
          m="md"
          total={pages}
          value={current}
          disabled={busy}
          onChange={(v) => {
            setPage(v);
            select([]);
          }}
        />
      )}
      <Modal
        centered
        opened={!!confirm.length}
        title={'永久删除 ' + confirm.length + ' 项？'}
        onClose={() => {
          if (!busy) ask([]);
        }}
      >
        <Stack>
          <Text size="sm">所选内容及其协作记录将被清除，删除后无法恢复。</Text>
          <Stack gap={4} mah={180} style={{ overflowY: 'auto' }}>
            {confirm.map((n) => (
              <Text size="sm" key={n.id} style={{ overflowWrap: 'anywhere' }}>
                {n.space ?? '个人空间'} / {n.title}
              </Text>
            ))}
          </Stack>
          <Group justify="end">
            <Button color="gray" variant="default" disabled={busy} onClick={() => ask([])}>
              取消
            </Button>
            <Button color="red" loading={busy} onClick={() => apply(confirm, 'purge')}>
              确认永久删除
            </Button>
          </Group>
        </Stack>
      </Modal>
    </CollectionPage>
  );
}
