import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  Alert,
  Badge,
  Button,
  Center,
  Checkbox,
  Container,
  Divider,
  Group,
  Loader,
  Modal,
  Paper,
  SimpleGrid,
  Stack,
  Switch,
  Tabs,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { ArrowLeft, Users, Files, ShieldCheck } from 'lucide-react';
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
  const [error, setError] = useState('');
  const [denied, setDenied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  function failure(e: unknown) {
    if (e instanceof ApiError && [401, 403, 404].includes(e.status)) setDenied(true);
    else setError(e instanceof ApiError ? e.message : '操作失败，请重试');
  }
  useEffect(() => {
    let alive = true;
    setBusy(true);
    const timer = setTimeout(() => {
      requestJson<Results>('/api/admin?' + new URLSearchParams({ tab, q: search, page: String(page) }))
        .then((v) => {
          if (alive) {
            setData(v);
            setLoaded(true);
            setError('');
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
      clearTimeout(timer);
    };
  }, [tab, search, page, version]);
  useEffect(() => {
    const refresh = () => reload((v) => v + 1);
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
  if (denied) return <Navigate to="/" replace />;
  if (!loaded)
    return (
      <Center h="100dvh">
        {error ? <Button onClick={() => reload((v) => v + 1)}>重新加载</Button> : <Loader />}
      </Center>
    );
  return (
    <Container size="md" py="xl">
      <Stack gap="lg">
        <Group justify="space-between">
          <Title order={2}>管理中心</Title>
          <Button component="a" href="/" leftSection={<ArrowLeft size={15} />} color="gray" variant="subtle">
            返回工作区
          </Button>
        </Group>
        <Tabs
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
          aria-label="搜索"
          placeholder={tab === 'articles' ? '搜索名称、标题或作者邮箱' : '搜索姓名或邮箱'}
          value={search}
          onChange={(e) => {
            setSearch(e.currentTarget.value);
            setPage(0);
          }}
        />
        {error && !target && <Alert color="red">{error}</Alert>}
        <Paper withBorder radius="lg" px="lg" style={{ overflowWrap: 'anywhere' }}>
          {busy ? (
            <Center py="xl">
              <Loader size="sm" />
            </Center>
          ) : (
            <>
              {tab === 'accounts' &&
                data?.accounts?.map((u) => (
                  <Group
                    key={u.id}
                    justify="space-between"
                    py="md"
                    style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
                  >
                    <div>
                      <Group gap={8}>
                        <Text fw={600}>{u.name}</Text>
                        <Badge variant="light" color={u.admin ? 'blue' : 'gray'}>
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
                      <Group gap="xs">
                        <Button
                          variant="light"
                          size="xs"
                          leftSection={<ShieldCheck size={14} />}
                          onClick={() => {
                            setError('');
                            setTarget(u);
                          }}
                        >
                          管理权限
                        </Button>
                        <Button
                          variant="subtle"
                          size="xs"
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
              {tab === 'articles' &&
                data?.articles?.map((n) => (
                  <Group
                    key={n.id}
                    justify="space-between"
                    py="md"
                    style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}
                  >
                    <div>
                      <Group gap={8}>
                        <Text fw={600}>{n.name}</Text>
                        <Badge variant="light" color="gray">
                          {n.board ? '画板' : '文档'}
                        </Badge>
                        {n.archived && <Badge color="orange">已归档</Badge>}
                      </Group>
                      <Text size="sm" c="dimmed">
                        {n.title !== n.name ? n.title + ' · ' : ''}
                        {n.email}
                      </Text>
                    </div>
                    <Button
                      size="xs"
                      variant="light"
                      color={n.archived ? 'blue' : 'red'}
                      disabled={saving}
                      onClick={() =>
                        change(
                          { op: n.archived ? 'restore' : 'archive', id: n.id },
                          (n.archived ? '恢复' : '归档') + '「' + n.name + '」？',
                        )
                      }
                    >
                      {n.archived ? '恢复' : '归档'}
                    </Button>
                  </Group>
                ))}
              {!(data?.accounts?.length || data?.articles?.length) && (
                <Text c="dimmed" ta="center" py="xl">
                  暂无匹配记录
                </Text>
              )}
            </>
          )}
        </Paper>
        <Group justify="center">
          <Button size="xs" variant="default" disabled={busy || !page} onClick={() => setPage(page - 1)}>
            上一页
          </Button>
          <Text size="sm">{page + 1}</Text>
          <Button
            size="xs"
            variant="default"
            disabled={busy || !data?.more}
            onClick={() => setPage(page + 1)}
          >
            下一页
          </Button>
        </Group>
      </Stack>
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
              description="可管理全站账号、权限及文章归档"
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
            {error && <Alert color="red">{error}</Alert>}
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
    </Container>
  );
}
