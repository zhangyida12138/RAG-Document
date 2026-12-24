import { message } from '../../components/message.tsx';
import { Profile } from './Profile.tsx';
import { AccountPassword } from './AccountPassword.tsx';
import { Sun, Moon, Monitor, Check, Library, KeyRound, LogOut, ArrowLeftRight, Type } from 'lucide-react';
import { FontSettings } from './Fonts.tsx';
import { ArticleMenu } from './ArticleMenu.tsx';
import { OtherLogin } from '../auth/OtherLogin.tsx';
import { useCan } from './permissions.ts';
import { ExportPanel } from './ExportPanel.tsx';
import { ActionIcon, Tabs, useMantineColorScheme } from '@mantine/core';
import {
  UserRound,
  Search,
  Settings,
  Share2,
  Trash2,
  MonitorSmartphone,
  Link2,
  Ellipsis,
  Shield,
} from 'lucide-react';
import { settleChanges } from './live.ts';
import { Spaces, type Space } from './Spaces.tsx';
import { createShareLink, spaceId } from './api.ts';
import { useEffect, useState } from 'react';
import { Button, Group, Menu, Modal, Select, Stack, Text, TextInput } from '@mantine/core';
import { openFind } from './findCommands.ts';
import { GlobalSearch } from './GlobalSearch.tsx';
import { spotlight } from '@mantine/spotlight';
import '@mantine/spotlight/styles.css';
import { requestJson, postJson } from '../../api/http.ts';
import type { UseDocumentResult } from './useDocument.ts';
import { ImportPanel } from './ImportPanel.tsx';
import { COPY_LINK_WARNING, copyLinkAfterConfirm } from './copyLink.ts';

type Data = {
  members?: { email: string; role: string }[];
  devices?: { id: string; agent: string; lastUsed: string; currentDevice: number }[];
};
type Panel =
  '个人资料' | '字体管理' | '绑定手机号' |
  '修改密码' | '管理空间成员' | '导入' | '导出' | '共享文档' | '会话与设备' | '移入回收站';
export function Actions({
  doc,
  spaces,
  admin,
  onLogout,
}: {
  onLogout: () => void;
  admin: boolean;
  doc: UseDocumentResult;
  spaces: Space[];
}) {
  const [code, setCode] = useState('');

  const [panel, setPanel] = useState<Panel | null>(null);
  const [copyConfirmOpen, setCopyConfirmOpen] = useState(false);
  const [data, setData] = useState<Data>({});
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('reader');
  const [busy, setBusy] = useState(false);
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const manage = panel === '管理空间成员';
  const readOnly = !!spaceId && !spaces.some((s) => s.id === spaceId && s.role !== 'reader');
  const can = useCan();
  const canCreate = can('read') && can('create') && !readOnly && !doc.creating;
  const canImport = can('read') && can('create') && can('import') && !readOnly;
  const canExport = can('read') && can('export');
  const owner = doc.draft?.role === 'owner' && !!doc.draft.liveId;
  const current = doc.notes.find((n) => n.id === doc.activeId);
  const allowed =
    (panel !== '导入' || canImport) &&
    (panel !== '导出' || canExport) &&
    (panel !== '移入回收站' || can('archive')) &&
    (panel !== '共享文档' || can('share')) &&
    (!manage || can('members'));
  useEffect(() => {
    if (!allowed) setPanel(null);
  }, [allowed]);
  const board = () => !readOnly && doc.createWith('无标题画板', 'ragdoc:canvas:1');
  const endpoint = manage
    ? '/api/spaces/' + spaceId
    : panel === '会话与设备'
      ? '/api/devices'
      : '/api/notes/' + doc.activeId + '/members';
  function close() {
    if (busy) return;
    setCode('');
    setPanel(null);
    setData({});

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
      if (panel === '移入回收站' || (panel === '会话与设备' && !result.devices?.some((d) => d.currentDevice)))
        location.reload();
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    let ignore = false;
    if (manage || panel === '会话与设备' || panel === '共享文档') {
      requestJson<Data>(endpoint)
        .then((value) => {
          if (!ignore) setData(value);
        })
        .catch((e) => {
          if (!ignore) message.error(e.message);
        });
    }
    return () => {
      ignore = true;
    };
  }, [endpoint, panel]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.isComposing || panel || !can('read') || e.altKey || !(e.metaKey || e.ctrlKey)) return;
      const key = e.code?.match(/^Key([FH])$/)?.[1]?.toLowerCase() ?? e.key.toLowerCase();
      const global = key === 'f' && e.shiftKey;
      if (!global && (!doc.activeId || e.shiftKey || (key !== 'f' && (key !== 'h' || current?.board)))) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (global) {
        spotlight.open();
      } else {
        spotlight.close();
        openFind(doc.activeId!, { replace: key === 'h' });
      }
    }
    window.addEventListener('keydown', key, { capture: true, passive: false });
    return () => window.removeEventListener('keydown', key, true);
  }, [panel, can, doc.activeId, current?.board]);

  return (
    <>
      <Spaces
        spaces={spaces}
        onManage={() => {
          setRole('reader');
          setPanel('管理空间成员');
        }}
      />
      {can('read') && (
        <ActionIcon
          variant="subtle"
          color="gray"
          title="全局搜索 (Ctrl + Shift + F)"
          aria-label="全局搜索"
          onClick={spotlight.open}
        >
          <Search size={17} />
        </ActionIcon>
      )}
      <GlobalSearch doc={doc} defaults={[
          ...(canCreate
            ? [
                { id: 'create', label: '新建文档', onClick: () => !readOnly && doc.createDocument() },
                ...(can('board') ? [{ id: 'board', label: '新建画板', onClick: board }] : []),
              ]
            : []),
          ...doc.notes
            .filter((n) => !n.folder && n.organization !== 'filed')
            .map((n) => ({
              id: n.id,
              label: n.name ?? n.title,
              keywords: [n.title],
              onClick: () => doc.selectNote(n.id),
            })),
        ]}
      />

      <Menu position="bottom-end" width={212} shadow="md" radius="md">
        <Menu.Target>
          <ActionIcon variant="subtle" color="gray" title="设置" aria-label="设置">
            <Settings size={17} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<UserRound size={16} />} onClick={() => setPanel('个人资料')}>
            个人资料
          </Menu.Item>
          <Menu.Divider />
          <Menu.Label>外观</Menu.Label>
          {([['light', '白天模式', Sun], ['dark', '夜间模式', Moon], ['auto', '跟随系统', Monitor]] as const)
            .map(([mode, label, Icon]) => (
              <Menu.Item key={mode} leftSection={<Icon size={16} />}
                rightSection={colorScheme === mode ? <Check size={15} /> : null}
                onClick={() => setColorScheme(mode)}>
                {label}
              </Menu.Item>
            ))}
          <Menu.Item leftSection={<Type size={16} />} onClick={() => setPanel('字体管理')}>
            字体管理
          </Menu.Item>
          <Menu.Divider />
          <Menu.Label>账号与安全</Menu.Label>
          <Menu.Item leftSection={<MonitorSmartphone size={16} />} onClick={() => setPanel('绑定手机号')}>
            绑定手机号
          </Menu.Item>
          <Menu.Item leftSection={<KeyRound size={16} />} onClick={() => setPanel('修改密码')}>
            修改密码
          </Menu.Item>
          <Menu.Item leftSection={<MonitorSmartphone size={16} />} onClick={() => setPanel('会话与设备')}>
            会话与设备
          </Menu.Item>

          <Menu.Divider />
          <Menu.Item color="red" leftSection={<LogOut size={16} />} onClick={onLogout}>
            退出登录
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      {(can('read') || admin) && (
        <Menu position="bottom-end" width={224} shadow="md" radius="md">
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" aria-label="更多操作" title="更多操作">
              <Ellipsis size={19} />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown style={{ maxHeight: '85dvh', overflowY: 'auto' }}>
            {!!doc.activeId && can('read') && (
              <>
                <Menu.Label>当前文档</Menu.Label>
                <Menu.Item leftSection={<Search size={16} />}
                  onClick={() => openFind(doc.activeId!, { replace: !current?.board })}>{current?.board ? '查找画板文字' : '查找和替换'}</Menu.Item>
                {current && (current.canOrganize || current.mine) && !current.folder && (
                  <ArticleMenu item={current} refresh={doc.reloadList} />
                )}
                {can('share') && current?.mine && (
                  <Menu.Item
                    leftSection={<Link2 size={16} />}
                    disabled={!doc.activeId}
                    onClick={() => setCopyConfirmOpen(true)}
                  >
                    复制链接
                  </Menu.Item>
                )}
                {owner && can('share') && !spaceId && (
                  <Menu.Item
                    leftSection={<Share2 size={16} />}
                    disabled={!owner}
                    onClick={() => {
                      setRole('reader');
                      setPanel('共享文档');
                    }}
                  >
                    共享文档
                  </Menu.Item>
                )}
                <Menu.Divider />
              </>
            )}
            {(canImport || canExport) && (
              <>
                <Menu.Label>文件</Menu.Label>
                <Menu.Item
                  leftSection={<ArrowLeftRight size={16} />}
                  onClick={() => setPanel(canExport ? '导出' : '导入')}
                >
                  {canImport && canExport ? '导入导出' : canImport ? '导入文件' : '导出文件'}
                </Menu.Item>
                <Menu.Divider />
              </>
            )}
            <Menu.Label>工作区</Menu.Label>
            {can('read') && (
              <Menu.Item hiddenFrom="xs" leftSection={<Search size={16} />} onClick={spotlight.open}>
                查找文档
              </Menu.Item>
            )}
            {can('read') && (
              <Menu.Item
                component="a"
                href="/library"
                target="_blank"
                rel="noopener"
                leftSection={<Library size={16} />}
              >
                我的知识库
              </Menu.Item>
            )}
            {can('read') && can('restore') && (
              <Menu.Item
                leftSection={<Trash2 size={16} />}
                component="a"
                href="/trash"
                target="_blank"
                rel="noopener"
              >
                回收站
              </Menu.Item>
            )}
            {admin && (
              <Menu.Item
                leftSection={<Shield size={16} />}
                component="a"
                href="/admin"
                target="_blank"
                rel="noopener"
              >
                后台管理
              </Menu.Item>
            )}
            {can('archive') && (owner || (!!spaceId && doc.draft?.role === 'editor')) && (
              <>
                <Menu.Divider />
                <Menu.Item
                  leftSection={<Trash2 size={16} />}
                  color="red"
                  disabled={!owner && !(spaceId && doc.draft?.role === 'editor')}
                  onClick={() => setPanel('移入回收站')}
                >
                  移入回收站
                </Menu.Item>
              </>
            )}
          </Menu.Dropdown>
        </Menu>
      )}
      <Modal
        opened={!!panel && allowed}
        onClose={close}
        title={(panel === '导入' || panel === '导出') && canImport && canExport ? '导入导出' : panel}
        centered
      >
        <Stack>
          {panel === '字体管理' && <FontSettings />}
          {panel === '绑定手机号' && <OtherLogin bind />}
          {panel === '个人资料' && <Profile />}
          {panel === '修改密码' && <AccountPassword />}
          {(manage || panel === '共享文档') && (
            <>
              {manage ? (
                <Text size="sm">已发布且可见的页面按成员角色开放。</Text>
              ) : (
                <Text size="sm">
                  {!current?.published
                    ? '当前为草稿，发布后授权才会生效。'
                    : !current.visible
                      ? '当前仅自己可见，开放可见范围后授权才会生效。'
                      : '仅共享此页。默认允许阅读，编辑需要单独授权。'}
                </Text>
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
                  <Button
                    size="compact-sm"
                    variant="subtle"
                    onClick={() => {
                      if (window.confirm('确认退出此设备？')) void change({ id: d.id });
                    }}
                  >
                    退出此设备
                  </Button>
                </div>
              ))}
              <Button
                color="red"
                variant="light"
                onClick={() => {
                  if (window.confirm('确认退出所有设备，包括当前浏览器？')) void change({ id: 'all' });
                }}
              >
                退出所有设备
              </Button>
            </>
          )}
          {panel === '移入回收站' && (
            <>
              <Text>
                确认将「{doc.notes.find((n) => n.id === doc.activeId)?.name ?? doc.draft?.title}
                」移入回收站？可从回收站恢复。
              </Text>
              <Button color="red" loading={busy} onClick={() => change({ operation: 'archive' })}>
                确认移入
              </Button>
            </>
          )}
          {(panel === '导入' || panel === '导出') && (
            <Tabs
              value={panel === '导出' ? 'export' : 'import'}
              onChange={(v) => {
                setPanel(v === 'export' ? '导出' : '导入');
              }}
            >
              <Tabs.List mb="lg">
                {canExport && (
                  <Tabs.Tab value="export" disabled={busy}>
                    导出
                  </Tabs.Tab>
                )}
                {canImport && (
                  <Tabs.Tab value="import" disabled={readOnly || busy}>
                    导入
                  </Tabs.Tab>
                )}
              </Tabs.List>
              {canExport && (
                <Tabs.Panel value="export">
                  <ExportPanel doc={doc} />
                </Tabs.Panel>
              )}
              {canImport && (
                <Tabs.Panel value="import">
                  <ImportPanel admin={admin} doc={doc} close={close} busy={busy} setBusy={setBusy} />
                </Tabs.Panel>
              )}
            </Tabs>
          )}
        </Stack>
      </Modal>
      <Modal
        opened={copyConfirmOpen}
        onClose={() => setCopyConfirmOpen(false)}
        title="复制链接"
        centered
      >
        <Stack>
          <Text size="sm">{COPY_LINK_WARNING}</Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setCopyConfirmOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => {
                setCopyConfirmOpen(false);
                void copyLinkAfterConfirm({
                  confirmed: true,
                  createLink: async () => {
                    if (!doc.activeId) throw new Error('当前没有打开的文档');
                    return (await createShareLink(doc.activeId)).url;
                  },
                  writeText: (text) => navigator.clipboard.writeText(text),
                  onCopied: () => {
                    message.success('链接已复制');
                  },
                  onError: (err) => {
                    message.error(err instanceof Error ? err.message : '复制链接失败，请稍后重试。');
                  },
                });
              }}
            >
              确认复制
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
