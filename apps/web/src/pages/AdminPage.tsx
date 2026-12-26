import { PageLoading } from '../components/PageLoading.tsx';
import { CollectionPage, EmptyList, ItemIcon } from './CollectionPage.tsx';
import styles from './CollectionPage.module.css';
import { useArticleBatch } from './useArticleBatch.tsx';
import { message } from '../components/message.tsx';
import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  Badge,
  Button,
  Center,
  Checkbox,
  Divider,
  Group,
  Modal,
  Avatar,
  SimpleGrid,
  Stack,
  Switch,
  Tabs,
  Text,
  TextInput,
} from '@mantine/core';
import { Search, Users, Files, ShieldCheck } from 'lucide-react';
import { permissionLabels, type ManagedUser, type ManagedArticle, type Permission } from '@ragdoc/contracts';
import { ApiError, requestJson, postJson } from '../api/http.ts';

type Results = { accounts?: ManagedUser[]; articles?: ManagedArticle[]; more: boolean };
const permissions = Object.keys(permissionLabels) as Permission[];
export default function AdminPage() {
  const [tab, setTab] = useState('accounts');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [version, reload] = useState(0);
  const [data, setData] = useState<Results>();
  const [target, setTarget] = useState<ManagedUser>();
  const [error, setError] = useState(false);
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  function failure(e: unknown) {
    if (e instanceof ApiError && [401, 403, 404].includes(e.status)) setDenied(true);
    else setError(true);
    message.error(e instanceof ApiError ? e.message : '操作失败，请重试');
  }
  useEffect(() => {
    let alive = true;
    const controller = new AbortController();
    setBusy(true);
    const timer = setTimeout(() => {
      requestJson<Results>('/api/admin?' + new URLSearchParams({ tab, q: search, page: String(page) }), {signal:controller.signal})
        .then((v) => {
          if (alive) {
            setData(v);
            setLoaded(true);
            setError(false);
          }
        })
        .catch((e) => {
          if (alive) failure(e);
        })
        .finally(() => {
          if (alive) setBusy(false);
        });
    }, 180);
    return () => {
      alive = false;
      controller.abort();
      clearTimeout(timer);
    };
  }, [tab, search, page, version]);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) reload((v) => v + 1); };
    const interval = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  async function change(body: object, question?: string) {
    if (saving || (question && !window.confirm(question))) return;
    setSaving(true);
    try {
      await postJson('/api/admin', body);
      setTarget(undefined);
      reload((v) => v + 1);
    } catch (e) {
      failure(e);
    } finally {
      setSaving(false);
    }
  }
  const batch = useArticleBatch(data?.articles?.filter(n => !n.archived) ?? [],
    JSON.stringify([tab, search, page]), 'admin', true, () => reload(v => v + 1));
  const [preview, setPreview] = useState<{title: string; text: string}>();
  async function view(id: string) {
    try {
      setPreview(await requestJson<{title: string; text: string}>('/api/admin?article=' + id));
    } catch (error) {
      message.error((error as Error).message);
    }
  }
  if (denied) return <Navigate to="/" replace />;
  if (!loaded)
    return (
      <Center h="100dvh">
        {error ? <Button onClick={() => reload((v) => v + 1)}>重新加载</Button> : <PageLoading />}
      </Center>
    );
  return (
    <CollectionPage section="admin">
      <Modal opened={!!preview} onClose={() => setPreview(undefined)} title={preview?.title} size="lg">
        <Text size="xs" c="dimmed" mb="md">只读正文 · 最近保存的版本</Text>
        <Text style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{preview?.text.trim() ? preview.text : '暂无文字内容'}</Text>
      </Modal>
      <div className={styles.toolbar}>
        <Tabs
          variant="pills"
          value={tab}
          onChange={(v) => {
            setTab(v ?? 'accounts');
            setSearch('');
            setPage(0);
          }}
        >
          <Tabs.List>
            <Tabs.Tab value="accounts" leftSection={<Users size={16} />}>
              用户管理
            </Tabs.Tab>
            <Tabs.Tab value="articles" leftSection={<Files size={16} />}>
              文章管理
            </Tabs.Tab>
          </Tabs.List>
        </Tabs>
        <TextInput
          className={styles.search}
          leftSection={<Search size={16} />}
          aria-label="搜索"
          placeholder={tab === 'articles' ? '搜索名称、标题或作者邮箱' : '搜索姓名或邮箱'}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setPage(0);
          }}
        />
      </div>
      <div>
        {busy ? (
          <Center py="xl">
            <PageLoading compact />
          </Center>
        ) : (
          <>
            {tab === 'accounts' &&
              data?.accounts?.map((u) => (
                <Group key={u.id} className={styles.row} gap="sm">
                  <Avatar color={u.admin ? 'brand' : 'gray'} radius="xl">
                    {Array.from(u.name)[0]}
                  </Avatar>
                  <div className={styles.details}>
                    <Group gap={8}>
                      <Text fw={600}>{u.name}</Text>
                      <Badge variant="light" color={u.admin ? 'brand' : 'gray'}>
                        {u.admin ? '管理员' : '普通用户'}
                      </Badge>
                      {u.status === 'disabled' && <Badge color="red">已停用</Badge>}
                    </Group>
                    <Text size="sm" c="dimmed">
                      {u.email}
                      {u.denied.length ? ' · 已限制 ' + u.denied.length + ' 项' : ''}
                    </Text>
                  </div>
                  {!u.protected && (
                    <Group gap="xs" className={styles.accountActions}>
                      <Button
                        variant="light"
                        size="xs"
                        leftSection={<ShieldCheck size={14} />}
                        onClick={() => {
                          setError(false);
                          setTarget(u);
                        }}
                      >
                        管理权限
                      </Button>
                      <Button
                        variant="subtle"
                        size="xs"
                        className={u.status === 'active' ? styles.danger : undefined}
                        color={u.status === 'active' ? 'red' : 'blue'}
                        disabled={saving}
                        onClick={() =>
                          change(
                            {
                              op: 'status',
                              id: u.id,
                              status: u.status === 'active' ? 'disabled' : 'active',
                            },
                            u.status === 'active' ? '停用 ' + u.email + ' 并撤销其全部会话？' : undefined,
                          )
                        }
                      >
                        {u.status === 'active' ? '停用' : '启用'}
                      </Button>
                    </Group>
                  )}
                </Group>
              ))}
            {tab === 'articles' && batch.toolbar}
            {tab === 'articles' &&
              data?.articles?.map((n) => (
                <Group key={n.id} className={styles.row} gap="sm">
                  {!n.archived && batch.checkbox(n)}
                  <ItemIcon icon={n.icon} board={n.board} />
                  <div className={styles.details}>
                    <Group gap={8}>
                      <Text fw={600}>{n.name}</Text>
                      <Badge variant="light" color="gray">
                        {n.board ? '画板' : '文档'}
                      </Badge>
                      {n.archived && <Badge color="orange">回收站</Badge>}
                    </Group>
                    <Text size="sm" c="dimmed">
                      {n.title !== n.name ? n.title + ' · ' : ''}
                      {n.email}
                    </Text>
                  </div>
                  {!n.board && <Button size="xs" variant="subtle" onClick={() => view(n.id)}>查看正文</Button>}
                  <Button
                    size="xs"
                    variant="light"
                    color={n.archived ? 'blue' : 'red'}
                    disabled={saving || batch.busy}
                    onClick={() =>
                      change(
                        { op: n.archived ? 'restore' : 'archive', id: n.id },
                        (n.archived ? '恢复' : '移入回收站') + '「' + n.name + '」？',
                      )
                    }
                  >
                    {n.archived ? '恢复' : '移入回收站'}
                  </Button>
                </Group>
              ))}
            {!(data?.accounts?.length || data?.articles?.length) && <EmptyList>暂无匹配记录</EmptyList>}
          </>
        )}
      </div>
      <Group justify="center" className={styles.footer}>
        <Button size="xs" variant="default" disabled={busy || !page} onClick={() => setPage(page - 1)}>
          上一页
        </Button>
        <Text size="sm">{page + 1}</Text>
        <Button size="xs" variant="default" disabled={busy || !data?.more} onClick={() => setPage(page + 1)}>
          下一页
        </Button>
      </Group>
      <Modal
        opened={!!target}
        onClose={() => {
          if (!saving) setTarget(undefined);
        }}
        title="管理权限"
        centered
        size="lg"
      >
        {target && (
          <Stack gap="lg">
            <Text>{target.email}</Text>
            <Switch
              label="管理员"
              description="可管理全站账号和权限，查看所有文章正文、删除及恢复文章"
              checked={target.admin}
              onChange={(e) => setTarget({ ...target, admin: e.currentTarget.checked })}
            />
            <Divider />
            <SimpleGrid cols={{ base: 1, xs: 2 }}>
              {permissions.map((key) => (
                <Checkbox
                  key={key}
                  label={permissionLabels[key]}
                  checked={!target.denied.includes(key)}
                  onChange={(e) =>
                    setTarget({
                      ...target,
                      denied: e.currentTarget.checked
                        ? target.denied.filter((v) => v !== key)
                        : [...target.denied, key],
                    })
                  }
                />
              ))}
            </SimpleGrid>
            <Text size="xs" c="dimmed">
              勾选允许使用的功能。文档和空间的原有访问限制仍然有效。
            </Text>
            <Group justify="space-between">
              <Button
                variant="subtle"
                color="gray"
                onClick={() => setTarget({ ...target, admin: false, denied: [] })}
              >
                恢复普通用户默认权限
              </Button>
              <Button
                loading={saving}
                onClick={() =>
                  change(
                    { op: 'access', id: target.id, admin: target.admin, denied: target.denied },
                    target.admin !== data?.accounts?.find((u) => u.id === target.id)?.admin
                      ? '确认更改 ' + target.email + ' 的管理员身份？'
                      : undefined,
                  )
                }
              >
                保存权限
              </Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </CollectionPage>
  );
}
