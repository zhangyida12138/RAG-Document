import { message } from '../components/message.tsx';
import { useEffect, useState } from 'react';
import {
  Container,
  Group,
  Stack,
  Button,
  Checkbox,
  TextInput,
  Paper,
  Title,
  Text,
  Loader,
  Modal,
  Pagination,
  ThemeIcon,
  Divider,
} from '@mantine/core';
import { Search, Folder, FileText, PenTool, Trash2, ArrowLeft, RotateCcw } from 'lucide-react';
import { requestJson, postJson } from '../api/http.ts';

type Item = {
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
    document.title = '回收站';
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
    <Container size="md" py="xl">
      <Stack gap="lg">
        <Group justify="space-between">
          <Group gap="xs">
            <Title order={2}>回收站</Title>
            <Text c="dimmed">{data?.notes.length}</Text>
          </Group>
          <Group gap="xs">
            <Button component="a" href="/library" variant="subtle" color="gray">
              我的知识库
            </Button>
            <Button
              component="a"
              href="/"
              variant="subtle"
              color="gray"
              leftSection={<ArrowLeft size={16} />}
            >
              返回工作区
            </Button>
          </Group>
        </Group>
        <TextInput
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
        {!data && !error && <Loader />}
        {data &&
          (!rows.length ? (
            <Stack align="center" py={70}>
              <Trash2 size={36} color="var(--app-muted)" />
              <Text c="dimmed">{query ? '没有匹配的项目' : '回收站为空'}</Text>
            </Stack>
          ) : (
            <Paper withBorder radius="lg" p="md">
              <Group justify="space-between" pb="md">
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
                const Icon = n.kind === '目录' ? Folder : n.kind === '画板' ? PenTool : FileText;
                return (
                  <div key={n.id}>
                    <Divider />
                    <Group py="sm" gap="sm" wrap="nowrap">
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
                      <ThemeIcon visibleFrom="xs" color="gray" variant="light" radius="md">
                        <Icon size={17} />
                      </ThemeIcon>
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
                      <Group gap={4} justify="end" style={{ maxWidth: '44%' }}>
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
            </Paper>
          ))}
        {pages > 1 && (
          <Pagination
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
      </Stack>
    </Container>
  );
}
