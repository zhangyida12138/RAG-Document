import { PageLoading } from '../components/PageLoading.tsx';
import { CollectionPage, EmptyList, ItemIcon } from './CollectionPage.tsx';
import styles from './CollectionPage.module.css';
import { useArticleBatch } from './useArticleBatch.tsx';
import { useDocumentClick } from '../features/notes/useDocumentClick.ts';
import { useNavigate } from 'react-router-dom';
import { message } from '../components/message.tsx';
import { useState, useEffect } from 'react';
import { PublishConfirm } from '../features/notes/PublishConfirm.tsx';
import { ArticleMenu } from '../features/notes/ArticleMenu.tsx';
import {
  Button,
  Group,
  Text,
  Stack,
  TextInput,
  SegmentedControl,
  Menu,
  ActionIcon,
  Modal,
  Badge,
} from '@mantine/core';
import { Ellipsis, Search, Pin } from 'lucide-react';
import { requestJson, postJson } from '../api/http.ts';
import type { AccessPolicy, Permission } from '@ragdoc/contracts';

type Item = {
  icon?: number | null;
  organization: 'pinned' | 'filed' | null;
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
  received: boolean;
};
type Data = AccessPolicy & { items: Item[] };
export default function LibraryPage() {
  const [data, setData] = useState<Data>();
  const [q, setQ] = useState('');
  const documentClick = useDocumentClick();
  const navigate = useNavigate();
  const [filter, setFilter] = useState(location.hash === '#archived' ? '已归档' : '全部');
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
    const channel = new BroadcastChannel('ragdoc.library');
    channel.onmessage = load;
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      channel.close();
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
  const query = q.trim().toLowerCase();
  const filtered = items.filter((n) => {
    if ((filter === '已归档') !== (n.organization === 'filed')) return false;
    if (filter === '已置顶' && n.organization !== 'pinned') return false;
    if (filter === '知识库' && !n.folder) return false;
    if (filter === '草稿' && n.published) return false;
    if (filter === '已发布' && !n.published) return false;
    if (filter === '仅自己' && n.visible) return false;
    return !query || [n.name, n.title, path(n)].join(' ').toLowerCase().includes(query);
  });
  const batch = useArticleBatch(filtered.filter(n => !n.folder), filter + ':' + q,
    filter === '已归档' ? 'filed' : 'library', can('archive'), () => setRefresh(v => v + 1));
  return (
    <CollectionPage section="library" link={can('read') && can('restore') ? 'trash' : undefined}>
      <div className={styles.toolbar}>
        <div className={styles.filters}>
          <SegmentedControl
            size="sm"
            data={['全部', '已置顶', '已归档', '知识库', '草稿', '已发布', '仅自己']}
            value={filter}
            onChange={(value) => {
              setFilter(value);
              history.replaceState(history.state, '', value === '已归档' ? '#archived' : location.pathname);
            }}
          />
        </div>
        <TextInput
          className={styles.search}
          aria-label="搜索知识库"
          placeholder="搜索名称、标题或空间"
          value={q}
          onChange={(e) => setQ(e.currentTarget.value)}
          leftSection={<Search size={16} />}
        />
      </div>
      {!data && (
        <Stack align="center" py="xl">
          {error ? <Button onClick={() => setRefresh((v) => v + 1)}>重新加载</Button> : <PageLoading compact />}
        </Stack>
      )}
      {batch.toolbar}
      {data && !filtered.length && <EmptyList>没有匹配的内容</EmptyList>}
      <div>
        {filtered.map((n) => {
          const action = !n.folder || can('rename') || can('archive') || (can('publish') && n.mine);
          return (
            <div key={n.id} className={styles.row}>
              <Group wrap="nowrap" gap="sm">
                {!n.folder && batch.checkbox(n)}
                <ItemIcon icon={n.icon} folder={n.folder} board={n.board} />
                <div className={styles.details}>
                  <Group gap={6} wrap="nowrap">
                    {n.organization === 'pinned' && (
                      <Pin size={14} aria-label="已置顶" className={styles.pin} />
                    )}
                    {n.folder ? (
                      <Text fw={600} truncate>
                        {n.name}
                      </Text>
                    ) : (
                      <Text
                        component="a"
                        className={styles.link}
                        onClick={(event) => {
                          const url = event.currentTarget.href;
                          const { pathname, search, hash } = event.currentTarget;
                          documentClick(event, url, () => navigate(pathname + search + hash));
                        }}
                        href={'/' + (n.spaceId ? '?space=' + encodeURIComponent(n.spaceId) : '') + '#' + n.id}
                        fw={600}
                        truncate
                      >
                        {n.name}
                      </Text>
                    )}
                  </Group>
                  <Text size="xs" c="dimmed" truncate title={path(n)}>
                    {path(n)}
                  </Text>
                  {n.title && n.title !== n.name && (
                    <Text size="sm" c="dimmed" truncate>
                      {n.title}
                    </Text>
                  )}
                </div>
                <Stack gap={4} align="end" miw={68}>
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
                      {!n.folder && <ArticleMenu item={n} refresh={() => setRefresh((v) => v + 1)} />}
                      {!n.received && can('rename') && (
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
                          <Menu.Item onClick={() => (n.published ? change(n, 'publish') : setPublishing(n))}>
                            {n.published ? '撤回为草稿' : '发布'}
                          </Menu.Item>
                          <Menu.Item onClick={() => change(n, 'visibility')}>
                            {n.visible ? '仅自己可见' : '按授权可见'}
                          </Menu.Item>
                        </>
                      )}
                      {!n.received && can('archive') && (
                        <Menu.Item color="red" onClick={() => setDialog({ item: n, op: 'archive' })}>
                          移入回收站
                        </Menu.Item>
                      )}
                    </Menu.Dropdown>
                  </Menu>
                )}
              </Group>
            </div>
          );
        })}
      </div>
      <Text className={styles.footer} c="dimmed" size="xs">
        置顶和归档仅影响自己的列表。归档会取消置顶，文章仍可通过原链接访问。发布目录不会发布其中的草稿。
      </Text>
      {publishing && (
        <PublishConfirm
          name={publishing.name}
          visible={publishing.visible}
          folder={publishing.folder}
          busy={pending}
          cancel={() => setPublishing(undefined)}
          confirm={() => change(publishing, 'publish')}
        />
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
    </CollectionPage>
  );
}
