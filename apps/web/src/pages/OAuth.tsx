import { useEffect, useState } from 'react';
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Container,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
  TextInput,
  Title,
} from '@mantine/core';
import { ShieldCheck } from 'lucide-react';
import { requestJson, postJson } from '../api/http.ts';

type Consent = {
  resource: string;
  name: string;
  account: string;
  userId: string;
  redirect: string;
  scopes: string[];
  spaces: { id: string; name: string }[];
};
type App = {
  status: 'pending' | 'active' | 'blocked';
  clientId: string;
  resource: string;
  id: string;
  name: string;
  launch?: string;
  scopes: string[];
  spaces: string[];
  created: string;
  last: string | null;
  expires: string;
};
const permissions: Record<string, string> = {
  'spaces:read': '查看知识库名称和编号',
  'documents:read': '读取目录、正文并导出文档',
  'documents:search': '搜索文档并读取匹配片段',
  'sync:read': '读取同步记录（接口尚未开放）',
};
const describe = (scope: string) => permissions[scope] ?? scope;

export function ConsentPage() {
  const [data, setData] = useState<Consent>();
  const [selected, select] = useState<string[]>([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const endpoint = '/api/oauth/consent' + location.search;
  useEffect(() => {
    if (window.top !== window.self) {
      setError('请在独立窗口打开授权页面');
      return;
    }
    let active = true;
    void requestJson<Consent>(endpoint)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [endpoint]);
  async function submit(allow: boolean) {
    setBusy(true);
    setError('');
    try {
      const result = await postJson<{ location: string }>(endpoint, {
        allow,
        spaces: selected,
        userId: data?.userId,
      });
      location.replace(result.location);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  const matching =
    data?.spaces.filter((space) => space.name.toLowerCase().includes(filter.trim().toLowerCase())) ?? [];
  const hiddenCount = selected.filter((id) => !matching.some((s) => s.id === id)).length;
  return (
    <Container size={540} py="xl">
      <Paper withBorder p="xl" radius="lg" style={{ overflowWrap: 'anywhere' }}>
        <Stack>
          <Group>
            <ShieldCheck />
            <Title order={2}>应用授权</Title>
          </Group>
          {error && (
            <Alert color="red">
              {error}
              {!data && (
                <Button component="a" href="/" variant="subtle" size="xs">
                  返回工作区
                </Button>
              )}
            </Alert>
          )}
          {!data && !error && <Loader />}
          {data && (
            <>
              <Text>
                <b>{data.name}</b> 请求访问你的笔记
              </Text>
              <Text size="sm">当前账号　{data.account}</Text>
              <Text size="sm">
                授权服务　{data.resource.endsWith('/mcp') ? 'MCP · Agent 工具' : 'Open API'}{' '}
              </Text>
              <Text size="sm" c="dimmed">
                回调地址　{data.redirect}
              </Text>
              <Stack gap={4}>
                <Text fw={600}>请求的权限</Text>
                {data.scopes.map((s) => (
                  <Text key={s} size="sm">
                    {describe(s)} · {s}
                  </Text>
                ))}
              </Stack>
              {data.spaces.length > 6 && (
                <TextInput
                  label="筛选知识库"
                  value={filter}
                  placeholder="输入知识库名称"
                  onChange={(event) => setFilter(event.currentTarget.value)}
                />
              )}
              <Checkbox.Group label="允许访问的知识库" value={selected} onChange={select}>
                <Stack gap="xs" mt="xs" p={4} mah="32vh" style={{ overflowY: 'auto' }}>
                  {matching.length === 0 && (
                    <Text size="sm" c="dimmed">
                      没有匹配的知识库
                    </Text>
                  )}
                  {matching.map((s) => (
                    <Checkbox key={s.id} value={s.id} disabled={busy} label={s.name} />
                  ))}
                </Stack>
              </Checkbox.Group>
              <Group justify="space-between">
                <Text size="sm" aria-live="polite">
                  已选 {selected.length} 个知识库
                </Text>
                {hiddenCount > 0 && (
                  <Button size="xs" variant="subtle" onClick={() => setFilter('')}>
                    显示隐藏的 {hiddenCount} 项
                  </Button>
                )}
                {selected.length > 0 && (
                  <Button size="xs" variant="subtle" disabled={busy} onClick={() => select([])}>
                    清空选择
                  </Button>
                )}
              </Group>
              <Text size="sm" c="dimmed">
                范围包含你可见的草稿和今后新增的文档。授权最长 30 天，退出登录后仍然有效。可在设置中随时撤销。
              </Text>
              <Group justify="flex-end">
                <Button variant="default" disabled={busy} onClick={() => submit(false)}>
                  拒绝
                </Button>
                <Button disabled={!selected.length || busy || hiddenCount > 0} onClick={() => submit(true)}>
                  允许访问
                </Button>
              </Group>
            </>
          )}
        </Stack>
      </Paper>
    </Container>
  );
}

const endpoint = '/api/oauth/apps';
const date = (value: string) => new Date(value).toLocaleString('zh-CN');
export function AuthorizedApps() {
  const [apps, setApps] = useState<App[]>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    void requestJson<{ apps: App[] }>(endpoint)
      .then((r) => {
        if (active) setApps(r.apps);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [attempt]);
  async function revoke(app: App, again = false) {
    if (!confirm(`将立即撤销「${app.name}」的这次授权。${again ? '随后前往应用重新授权。' : ''}继续吗？`))
      return;
    setBusy(true);
    setError('');
    try {
      setApps((await postJson<{ apps: App[] }>(endpoint, { id: app.id })).apps);
      if (again && app.launch) location.assign(app.launch);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      {error && (
        <Alert color="red">
          {error}
          <Button variant="subtle" size="xs" onClick={() => retry((n) => n + 1)}>
            重新加载
          </Button>
        </Alert>
      )}
      {!apps && !error && <Loader />}
      {apps?.length === 0 && <Text c="dimmed">暂无有效授权。请从需要连接的应用发起授权。</Text>}
      {apps?.map((app) => (
        <Paper key={app.id} withBorder p="md" style={{ overflowWrap: 'anywhere' }}>
          <Stack gap="xs">
            <Group justify="space-between">
              <Text fw={650}>{app.name}</Text>
              <Badge color={app.status === 'active' ? 'teal' : 'orange'} variant="light">
                {app.status === 'blocked'
                  ? '配置已限制'
                  : app.status === 'pending'
                    ? '等待应用换证'
                    : '已连接'}
              </Badge>
            </Group>
            <Text size="sm" c="dimmed">
              {app.resource.endsWith('/mcp') ? 'MCP · Agent 工具' : 'Open API'} · {app.clientId}
            </Text>
            {app.status === 'blocked' && (
              <Text size="sm">当前应用配置不允许这次授权。撤销后，即使恢复原配置也无法继续使用旧凭证。</Text>
            )}
            <Text size="sm">{app.scopes.map(describe).join('、')}</Text>
            <Text size="sm">知识库　{app.spaces.join('、')}</Text>
            <Text size="xs" c="dimmed">
              授权于 {date(app.created)} · 到期于 {date(app.expires)}
            </Text>
            <Text size="xs" c="dimmed">
              最近访问　{app.last ? date(app.last) : '尚未访问'}
            </Text>
            <Group>
              <Button color="red" size="xs" variant="light" disabled={busy} onClick={() => revoke(app)}>
                撤销授权
              </Button>
              {app.launch ? (
                <Button size="xs" variant="default" disabled={busy} onClick={() => revoke(app, true)}>
                  重新授权
                </Button>
              ) : (
                app.status !== 'blocked' && <Text size="xs">撤销后请从原应用重新授权</Text>
              )}
            </Group>
          </Stack>
        </Paper>
      ))}
    </>
  );
}
