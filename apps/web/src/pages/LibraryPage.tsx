import { message } from '../components/message.tsx';
import { useState, useEffect } from 'react';
import { PublishConfirm } from '../features/notes/PublishConfirm.tsx';
import {
  Container,
  Title,
  Button,
  Group,
  Text,
  Stack,
  TextInput,
  SegmentedControl,
  Paper,
  Menu,
  ActionIcon,
  Modal,
  Badge,
  Loader,
} from '@mantine/core';
import { ArrowLeft, Ellipsis, Folder, FileText, PenTool, Search } from 'lucide-react';
import { requestJson, postJson } from '../api/http.ts';
import type { AccessPolicy, Permission } from '@ragdoc/contracts';

type Item = {
  id: string;
  name: string;
  spaceId: string | null;
  space: string | null;
  parentId: string | null;
  title: string | null;
  folder: boolean;
  board: boolean;
  published: boolean;
  visible: boolean;
  mine: boolean;
};
type Data = AccessPolicy & { items: Item[] };
export default function LibraryPage() {
  const [data, setData] = useState<Data>();
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('全部');
  const [error, setError] = useState(false);
  const [pending, setPending] = useState(false);
  const [publishing, setPublishing] = useState<Item>();
  const [dialog, setDialog] = useState<{ item: Item; op: 'rename' | 'archive' }>();
  const [name, setName] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let alive = true;
    const load = () =>
      requestJson<Data>('/api/library')
        .then((r) => {
          if (alive) {
            setData(r);
            setError(false);
          }
        })
        .catch((e) => {
          if (alive) {
            message.error(e.message);
            setError(true);
          }
        });
    void load();
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      window.removeEventListener('focus', load);
    };
  }, [refresh]);
  const can = (key: Permission) => !!data && !data.denied.includes(key);
  async function change(item: Item, op: 'rename' | 'archive' | 'publish' | 'visibility') {
    setPending(true);
    try {
      if (op === 'publish' || op === 'visibility')
        await postJson('/api/library', {
          id: item.id,
          ...(op === 'publish' ? { published: !item.published } : { visible: !item.visible }),
        });
      else if (op === 'archive' && !item.folder)
        await postJson('/api/notes/' + item.id + '/members', { operation: 'archive' });
      else
        await postJson('/api/nodes' + (item.spaceId ? '?space=' + encodeURIComponent(item.spaceId) : ''), {
          op,
          id: item.id,
          name,
        });
      setDialog(undefined);
      setPublishing(undefined);
      setRefresh((v) => v + 1);
      const channel = new BroadcastChannel('ragdoc.library');
      channel.postMessage(item.id);
      channel.close();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  const items = data?.items ?? [];
  const byId = new Map(items.map((n) => [n.id, n]));
  function path(n: Item) {
    const names = [];
    let parent = n.parentId;
    while (parent && names.length < 8) {
      const item = byId.get(parent);
      if (!item) break;
      names.unshift(item.name);
      parent = item.parentId;
    }
    return [n.space ?? '个人空间', ...names].join(' / ');
  }
  const filtered = items.filter(
    (n) =>
      (filter === '全部' ||
        (filter === '知识库'
          ? n.folder
          : filter === '草稿'
            ? !n.published
            : filter === '已发布'
              ? n.published
              : !n.visible)) &&
      [n.name, n.title, path(n)].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <Container size="md" py="xl">
      <Stack gap="lg">
        <Group justify="space-between">
          <Group>
            <Title order={2}>我的知识库</Title>
            {can('read') && can('restore') && (
              <Button component="a" href="/trash" variant="light" color="gray">
                回收站
              </Button>
            )}
          </Group>
          <Button component="a" href="/" variant="subtle" color="gray" leftSection={<ArrowLeft size={16} />}>
            返回工作区
          </Button>
        </Group>
        <Group justify="space-between">
          <SegmentedControl
            size="xs"
            data={['全部', '知识库', '草稿', '已发布', '仅自己']}
            value={filter}
            onChange={setFilter}
          />
          <TextInput
            aria-label="搜索知识库"
            placeholder="搜索名称、标题或空间"
            value={q}
            onChange={(e) => setQ(e.currentTarget.value)}
            leftSection={<Search size={16} />}
          />
        </Group>
        {!data && (error ? <Button onClick={() => setRefresh(v => v + 1)}>重新加载</Button> : <Loader />)}
        {data && !filtered.length && (
          <Text c="dimmed" ta="center" my="xl">
            没有匹配的内容
          </Text>
        )}
        <Stack gap={8}>
          {filtered.map((n) => {
            const Icon = n.folder ? Folder : n.board ? PenTool : FileText;
            const action = can('rename') || can('archive') || (can('publish') && n.mine);
            return (
              <Paper key={n.id} withBorder radius="md" p="md">
                <Group wrap="nowrap" gap="sm">
                  <Icon size={18} style={{ flexShrink: 0 }} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <Text size="xs" c="dimmed" truncate>
                      {path(n)}
                    </Text>
                    {n.folder ? (
                      <Text fw={600} truncate>
                        {n.name}
                      </Text>
                    ) : (
                      <Text
                        component="a"
                        href={'/' + (n.spaceId ? '?space=' + encodeURIComponent(n.spaceId) : '') + '#' + n.id}
                        fw={600}
                        truncate
                      >
                        {n.name}
                      </Text>
                    )}
                    {n.title && n.title !== n.name && (
                      <Text size="sm" c="dimmed" truncate>
                        {n.title}
                      </Text>
                    )}
                  </div>
                  <Stack gap={4} align="end">
                    <Badge variant="light" color={n.published ? 'teal' : 'gray'}>
                      {n.published ? '已发布' : '草稿'}
                    </Badge>
                    <Text size="xs" c="dimmed">
                      {!n.visible ? '仅自己' : n.published ? '按授权可见' : '未开放'}
                    </Text>
                  </Stack>
                  {action && (
                    <Menu position="bottom-end" width={190} shadow="sm">
                      <Menu.Target>
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          aria-label={'管理 · ' + n.name}
                          disabled={pending}
                        >
                          <Ellipsis size={17} />
                        </ActionIcon>
                      </Menu.Target>
                      <Menu.Dropdown>
                        {can('rename') && (
                          <Menu.Item
                            onClick={() => {
                              setName(n.name);
                              setDialog({ item: n, op: 'rename' });
                            }}
                          >
                            重命名
                          </Menu.Item>
                        )}
                        {n.mine && can('publish') && (
                          <>
                            <Menu.Item onClick={() => n.published ? change(n, 'publish') : setPublishing(n)}>
                              {n.published ? '撤回为草稿' : '发布'}
                            </Menu.Item>
                            <Menu.Item onClick={() => change(n, 'visibility')}>
                              {n.visible ? '仅自己可见' : '按授权可见'}
                            </Menu.Item>
                          </>
                        )}
                        {can('archive') && (
                          <Menu.Item color="red" onClick={() => setDialog({ item: n, op: 'archive' })}>
                            移入回收站
                          </Menu.Item>
                        )}
                      </Menu.Dropdown>
                    </Menu>
                  )}
                </Group>
              </Paper>
            );
          })}
        </Stack>
        <Text c="dimmed" size="xs">
          发布后按已有授权开放。发布目录不会发布其中的草稿。设为仅自己可见时，下级内容也会收起，作者仍可查看自己的内容。
        </Text>
        {publishing && (
          <PublishConfirm name={publishing.name} visible={publishing.visible} folder={publishing.folder}
            busy={pending} cancel={() => setPublishing(undefined)} confirm={() => change(publishing, 'publish')} />
        )}
        <Modal
          opened={!!dialog}
          centered
          onClose={() => {
            setDialog(undefined);
            setError(false);
          }}
          title={dialog?.op === 'archive' ? '移入回收站' : '重命名'}
        >
          {dialog && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void change(dialog.item, dialog.op);
              }}
            >
              <Stack>
                {dialog.op === 'archive' ? (
                  <Text>确认移除「{dialog.item.name}」？下级内容会保留。</Text>
                ) : (
                  <TextInput
                    data-autofocus
                    label="名称"
                    maxLength={200}
                    value={name}
                    onChange={(e) => setName(e.currentTarget.value)}
                  />
                )}
                <Button
                  type="submit"
                  color={dialog.op === 'archive' ? 'red' : 'blue'}
                  disabled={dialog.op === 'rename' && !name.trim()}
                  loading={pending}
                >
                  {dialog.op === 'archive' ? '确认删除' : '保存'}
                </Button>
              </Stack>
            </form>
          )}
        </Modal>
      </Stack>
    </Container>
  );
}
