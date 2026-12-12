import { ExportPanel } from './ExportPanel.tsx';
import { ActionIcon, Tabs } from '@mantine/core';
import {
  Search,
  Settings,
  Share2,
  Trash2,
  MonitorSmartphone,
  Link2,
  Ellipsis,
  PenTool,
  Shield,
} from 'lucide-react';
import { settleChanges } from './live.ts';
import { Spaces, type Space } from './Spaces.tsx';
import { spaceId } from './api.ts';
import { useEffect, useState } from 'react';
import { Alert, Button, FileButton, Group, Menu, Modal, Select, Stack, Text, TextInput } from '@mantine/core';
import { Spotlight, spotlight } from '@mantine/spotlight';
import '@mantine/spotlight/styles.css';
import { requestJson, postJson } from '../../api/http.ts';
import type { UseDocumentResult } from './useDocument.ts';
import type { parseFile } from './markdown.ts';

type Data = {
  memory?: number;
  uptime?: number;
  accounts?: { id: string; name: string; email: string; status: string }[];
  members?: { email: string; role: string }[];
  devices?: { id: string; agent: string; lastUsed: string; currentDevice: number }[];
  notes?: { id: string; title: string }[];
};
type Panel =
  '后台管理' | '管理空间成员' | '设置' | '共享文档' | '会话与设备' | '回收站' | '移入回收站' | '链接已复制';
export function Actions({ doc, spaces, admin }: { admin: boolean; doc: UseDocumentResult; spaces: Space[] }) {
  const [code, setCode] = useState('');

  const [panel, setPanel] = useState<Panel | null>(null);
  const [data, setData] = useState<Data>({});
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('reader');
  const [file, setFile] = useState<Awaited<ReturnType<typeof parseFile>>>();
  const [busy, setBusy] = useState(false);
  const manage = panel === '管理空间成员';
  const readOnly = !!spaceId && !spaces.some((s) => s.id === spaceId && s.role !== 'reader');
  const canCreate = !readOnly && !doc.creating;
  const owner = doc.draft?.role === 'owner' && !!doc.draft.liveId;
  const board = () => !readOnly && doc.createWith('无标题画板', 'ragdoc:canvas:1');
  const endpoint =
    panel === '后台管理'
      ? '/api/admin'
      : manage
        ? '/api/spaces/' + spaceId
        : panel === '会话与设备'
          ? '/api/devices'
          : panel === '回收站'
            ? '/api/trash'
            : '/api/notes/' + doc.activeId + '/members';
  function close() {
    setCode('');
    setPanel(null);
    setData({});
    setError('');
    setFile(undefined);
    setEmail('');
  }
  async function change(body: object) {
    setBusy(true);
    try {
      if (
        (panel === '会话与设备' || panel === '移入回收站') &&
        (!(await doc.saveNow()) || !(await settleChanges()))
      )
        throw Error('仍有编辑待保存，请稍后重试');
      const result = await postJson<Data & { code?: string }>(endpoint, body);
      if (result.code) {
        setCode(result.code);
        return;
      }
      setCode('');
      setData(result);
      setEmail('');
      setError('');
      if (panel === '回收站') doc.reloadList();
      if (panel === '移入回收站' || (panel === '会话与设备' && !result.devices?.some((d) => d.currentDevice)))
        location.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let ignore = false;
    if (
      panel === '后台管理' ||
      manage ||
      panel === '会话与设备' ||
      panel === '共享文档' ||
      panel === '回收站'
    ) {
      requestJson<Data>(endpoint)
        .then((value) => {
          if (!ignore) setData(value);
        })
        .catch((e) => {
          if (!ignore) setError(e.message);
        });
    }
    return () => {
      ignore = true;
    };
  }, [endpoint, panel]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (!e.isComposing && !e.altKey && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !panel) {
        e.preventDefault();
        spotlight.open();
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [panel]);

  return (
    <>
      <Spaces spaces={spaces} onManage={() => setPanel('管理空间成员')} />
      <ActionIcon
        visibleFrom="xs"
        variant="subtle"
        color="gray"
        title="查找文档 (⌘/Ctrl + K)"
        aria-label="查找文档"
        onClick={spotlight.open}
      >
        <Search size={17} />
      </ActionIcon>
      <Spotlight
        shortcut={null}
        searchProps={{ placeholder: '按标题查找文档或画板' }}
        nothingFound="未找到文档"
        limit={15}
        actions={[
          ...(canCreate
            ? [
                { id: 'create', label: '新建文档', onClick: () => !readOnly && doc.createDocument() },
                { id: 'board', label: '新建画板', onClick: board },
              ]
            : []),
          ...doc.notes.map((n) => ({ id: n.id, label: n.title, onClick: () => doc.selectNote(n.id) })),
        ]}
      />
      <ActionIcon
        color="gray"
        variant="subtle"
        aria-label="设置"
        title="设置"
        onClick={() => setPanel('设置')}
      >
        <Settings size={17} />
      </ActionIcon>
      <Menu position="bottom-end" width={208} shadow="md">
        <Menu.Target>
          <Button size="compact-sm" color="gray" variant="subtle" aria-label="更多操作">
            <Ellipsis size={19} />
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<Search size={16} />} onClick={spotlight.open}>
            查找文档
          </Menu.Item>
          <Menu.Item leftSection={<PenTool size={16} />} disabled={readOnly} onClick={board}>
            新建画板
          </Menu.Item>
          <Menu.Item
            leftSection={<Link2 size={16} />}
            disabled={!doc.activeId}
            onClick={() =>
              navigator.clipboard
                .writeText(location.href)
                .then(() => setPanel('链接已复制'))
                .catch(() => {
                  setPanel('链接已复制');
                  setError('复制失败，请直接复制浏览器地址。');
                })
            }
          >
            复制链接
          </Menu.Item>
          {!spaceId && (
            <Menu.Item
              leftSection={<Share2 size={16} />}
              disabled={!owner}
              onClick={() => setPanel('共享文档')}
            >
              共享文档
            </Menu.Item>
          )}
          <Menu.Divider />
          {admin && (
            <Menu.Item leftSection={<Shield size={16} />} onClick={() => setPanel('后台管理')}>
              后台管理
            </Menu.Item>
          )}
          <Menu.Item leftSection={<MonitorSmartphone size={16} />} onClick={() => setPanel('会话与设备')}>
            会话与设备
          </Menu.Item>
          <Menu.Item leftSection={<Trash2 size={16} />} onClick={() => setPanel('回收站')}>
            回收站
          </Menu.Item>
          <Menu.Item
            leftSection={<Trash2 size={16} />}
            color="red"
            disabled={!owner && !(spaceId && doc.draft?.role === 'editor')}
            onClick={() => setPanel('移入回收站')}
          >
            移入回收站
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <Modal opened={!!panel} onClose={close} title={panel} centered>
        <Stack>
          {error && <Alert color="red">{error}</Alert>}
          {panel === '后台管理' && (
            <>
              <Text size="sm">
                应用已运行 {data.uptime} 秒 · 内存 {data.memory} MiB
              </Text>
              {data.accounts?.map((account) => (
                <Group key={account.id} justify="space-between">
                  <Text size="sm">
                    {account.name} · {account.email}
                  </Text>
                  <Button
                    color={account.status === 'active' ? 'red' : 'blue'}
                    variant="light"
                    disabled={busy}
                    onClick={() => {
                      if (account.status === 'active' && !window.confirm('停用账号并撤销其全部会话？'))
                        return;
                      void change({
                        id: account.id,
                        status: account.status === 'active' ? 'disabled' : 'active',
                      });
                    }}
                  >
                    {account.status === 'active' ? '停用' : '启用'}
                  </Button>
                </Group>
              ))}
            </>
          )}
          {panel === '链接已复制' && <Text>只有已获授权的账号可以查看此链接。</Text>}
          {(manage || panel === '共享文档') && (
            <>
              {manage ? (
                <Text size="sm">成员可以访问空间中的全部页面与画板。</Text>
              ) : (
                <Text size="sm">仅共享当前页面，子页面仍保持原有权限。</Text>
              )}
              <TextInput label="已注册成员邮箱" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Select
                label="正文权限"
                allowDeselect={false}
                data={[
                  { value: 'reader', label: '可阅读' },
                  { value: 'editor', label: '可编辑' },
                ]}
                value={role}
                onChange={(v) => setRole(v ?? 'reader')}
              />
              <Button loading={busy} disabled={!email} onClick={() => change({ email, role })}>
                添加或更新权限
              </Button>
              {manage && (
                <>
                  <Button variant="light" onClick={() => change({ op: 'invite', role })}>
                    生成一次性邀请码（24 小时）
                  </Button>
                  {code && (
                    <TextInput
                      label="发送给对方，注册后从空间菜单加入"
                      readOnly
                      value={code}
                      onFocus={(e) => e.target.select()}
                    />
                  )}
                  <Button variant="subtle" color="red" onClick={() => change({ op: 'cancel' })}>
                    撤销所有未使用的邀请码
                  </Button>
                </>
              )}
              {data.members?.map((m) => (
                <Group key={m.email} justify="space-between">
                  <Text size="sm">
                    {m.email} · {m.role === 'reader' ? '只读' : '可编辑'}
                  </Text>
                  <Button
                    size="compact-sm"
                    variant="subtle"
                    color="red"
                    onClick={() => change({ email: m.email, role: 'remove' })}
                  >
                    移除
                  </Button>
                </Group>
              ))}
            </>
          )}
          {panel === '会话与设备' && (
            <>
              {data.devices?.map((d) => (
                <div key={d.id}>
                  <Text size="sm">
                    {d.currentDevice ? '当前设备' : '其他设备'} · {new Date(d.lastUsed).toLocaleString()}
                  </Text>
                  <Text size="xs" c="dimmed">
                    {d.agent}
                  </Text>
                  <Button size="compact-sm" variant="subtle" onClick={() => change({ id: d.id })}>
                    退出此设备
                  </Button>
                </div>
              ))}
              <Button color="red" variant="light" onClick={() => change({ id: 'all' })}>
                退出所有设备
              </Button>
            </>
          )}
          {panel === '移入回收站' && (
            <>
              <Text>确认归档「{doc.draft?.title}」？可从回收站恢复。</Text>
              <Button color="red" loading={busy} onClick={() => change({ operation: 'archive' })}>
                确认移入
              </Button>
            </>
          )}
          {panel === '回收站' && (
            <>
              {data.notes?.length === 0 && <Text>回收站为空</Text>}
              {data.notes?.map((n) => (
                <Group key={n.id} justify="space-between">
                  <Text>{n.title}</Text>
                  <Button size="compact-sm" onClick={() => change({ id: n.id })}>
                    恢复
                  </Button>
                </Group>
              ))}
            </>
          )}
          {panel === '设置' && (
            <Tabs defaultValue="export">
              <Tabs.List mb="lg">
                <Tabs.Tab value="export">导出</Tabs.Tab>
                <Tabs.Tab value="import" disabled={readOnly}>
                  导入
                </Tabs.Tab>
              </Tabs.List>
              <Tabs.Panel value="export">
                <ExportPanel doc={doc} />
              </Tabs.Panel>
              <Tabs.Panel value="import">
                <Stack>
                  <FileButton
                    accept=".md"
                    onChange={async (f) => {
                      if (!f) return;
                      setError('');
                      setFile(undefined);
                      try {
                        const parsed = await (await import('./markdown.ts')).parseFile(f);
                        if (doc.notes.some((n) => n.title === parsed.title)) parsed.title += ' (副本)';
                        setFile(parsed);
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >
                    {(props) => (
                      <Button {...props} variant="light">
                        选择 .md 文件
                      </Button>
                    )}
                  </FileButton>
                  {file && (
                    <>
                      <TextInput
                        label="文档标题"
                        value={file.title}
                        maxLength={200}
                        onChange={(e) => setFile({ ...file, title: e.target.value })}
                      />
                      {file.warning && <Alert color="orange">{file.warning}</Alert>}
                      <Text size="xs" c="dimmed">
                        原文预览 · 最多显示 1400 字
                      </Text>
                      <Text
                        size="sm"
                        style={{
                          whiteSpace: 'pre-wrap',
                          overflowWrap: 'anywhere',
                          maxHeight: 240,
                          overflow: 'auto',
                        }}
                      >
                        {file.preview}
                      </Text>
                      <Button
                        disabled={!file.title.trim() || file.title.length > 200}
                        onClick={() => {
                          doc.createWith(file.title, file.content);
                          close();
                        }}
                      >
                        导入为新文档
                      </Button>
                    </>
                  )}
                </Stack>
              </Tabs.Panel>
            </Tabs>
          )}
        </Stack>
      </Modal>
    </>
  );
}
