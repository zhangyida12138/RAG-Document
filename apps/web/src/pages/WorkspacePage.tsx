import { message, ErrorMessage } from '../components/message.tsx';
import { Publish } from '../features/notes/Publish.tsx';
import { Modal } from '@mantine/core';
import { Permissions, useCan } from '../features/notes/permissions.ts';
import type { AccessPolicy, Permission } from '@ragdoc/contracts';
import { Center, Loader, Button } from '@mantine/core';
import { PanelLeft } from 'lucide-react';
import { settleChanges } from '../features/notes/live.ts';
import type { Space } from '../features/notes/Spaces.tsx';
import { spaceId } from '../features/notes/api.ts';
import { ApiError, requestJson } from '../api/http.ts';
import { Actions } from '../features/notes/Actions.tsx';
import { useState, useEffect } from 'react';

import { AppShell, ActionIcon, Drawer, Group, Text } from '@mantine/core';
import { useDisclosure, useMediaQuery, useLocalStorage } from '@mantine/hooks';

import { logout } from '../api/auth.ts';
import { PlusIcon } from '../components/icons.tsx';
import { useSession } from '../features/auth/session.tsx';
import { DocumentTree } from '../features/notes/DocumentTree.tsx';
import { EditorPane } from '../features/notes/EditorPane.tsx';

import { useDocument } from '../features/notes/useDocument.ts';
import classes from './WorkspacePage.module.css';

const HEADER_HEIGHT = 48;
const SIDEBAR_WIDTH = 270;
/** 与 AppShell navbar 的 breakpoint 对齐：Mantine md = 62em */
const MOBILE_QUERY = '(max-width: 62em)';

/**
 * 登录后的工作区：文档树（桌面侧栏 / 移动端抽屉）+ 居中编辑区。
 *
 * 会话守卫仍由路由层的 RequireAuth 负责，这里只做布局与文档交互，不碰跳转逻辑。
 */
export function WorkspacePage() {
  type State = AccessPolicy & { spaces: Space[] };
  const [state, setState] = useState<State>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true,
      seq = 0;
    async function load() {
      const current = ++seq;
      try {
        const result = await requestJson<State>('/api/spaces');
        if (alive && current === seq) {
          setState((prev) => (JSON.stringify(prev) === JSON.stringify(result) ? prev : result));
          setFailed(false);
        }
      } catch (error) {
        if (alive && current === seq && error instanceof ApiError && error.status === 401) {
          location.replace('/login');
          return;
        }
        if (alive && current === seq) {
          setFailed(true);
          message.error('工作区加载失败，请重试');
        }
      }
    }
    void load();
    const timer = setInterval(load, 15000);
    window.addEventListener('focus', load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, []);
  if (!state)
    return (
      <Center h="100dvh">
        {failed ? <Button onClick={() => location.reload()}>重新加载工作区</Button> : <Loader />}
      </Center>
    );
  const can = (key: Permission) => !state.denied.includes(key);
  return (
    <Permissions.Provider value={can}>
      <Workspace key={String(can('read'))} spaces={state.spaces} admin={state.admin} />
    </Permissions.Provider>
  );
}
function Workspace({ spaces, admin }: { spaces: Space[]; admin: boolean }) {
  const can = useCan();
  const { signOut } = useSession();

  const [confirm, setConfirm] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const [width, setWidth] = useLocalStorage({ key: 'ragdoc.sidebar.width', defaultValue: SIDEBAR_WIDTH });
  const [resizing, setResizing] = useState(false);
  const [navbarCollapsed, setNavbarCollapsed] = useLocalStorage({
    key: 'ragdoc.sidebar.hidden',
    defaultValue: false,
  });
  const [drawerOpened, drawerHandlers] = useDisclosure(false);
  const isMobile = useMediaQuery(MOBILE_QUERY);

  const doc = useDocument(can('read'));
  useEffect(() => {
    if (!can('read')) return;
    const channel = new BroadcastChannel('ragdoc.library');
    channel.onmessage = () => doc.reloadList();
    return () => channel.close();
  }, [doc.reloadList, can]);
  const readOnly =
    !can('read') || (!!spaceId && !spaces.some((s) => s.id === spaceId && s.role !== 'reader'));

  useEffect(() => {
    document.title = doc.draft?.title || '工作区';
  }, [doc.draft?.title]);
  const ancestors = [];
  let parent = doc.notes.find((n) => n.id === doc.activeId)?.parentId;
  while (parent && ancestors.length < 8) {
    const item = doc.notes.find((n) => n.id === parent);
    if (!item) break;
    ancestors.unshift(item);
    parent = item.parentId;
  }

  const sidebarOpen = isMobile ? drawerOpened : !navbarCollapsed;

  function toggleSidebar() {
    if (isMobile) {
      drawerHandlers.toggle();
      return;
    }
    setNavbarCollapsed((v) => !v);
  }

  async function handleSignOut() {
    setSigningOut(true);
    // 先把未保存的改动落库，再撤销会话，避免退出时丢掉最后一次输入
    if (!(await doc.saveNow()) || !(await settleChanges())) {
      setSigningOut(false);
      message.error('仍有内容等待保存，请恢复网络后再退出。');
      return;
    }
    try {
      await logout();
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) {
        setSigningOut(false);
        message.error('退出失败，请检查网络后重试');
        return;
      }
    }
    signOut();
    location.replace('/login');
  }

  const tree = can('read') && (
    <DocumentTree
      readOnly={readOnly}
      onPage={(title, content) => doc.createWith(title, content)}
      onChild={(id) => doc.createWith('无标题文档', '', id)}
      beforeDelete={async () => (await doc.saveNow()) && (await settleChanges())}
      notes={doc.notes}
      activeId={doc.activeId}
      status={doc.listStatus}
      errorMessage={doc.listError}
      creating={doc.creating}
      onSelect={doc.selectNote}
      onCreate={readOnly ? () => {} : doc.createDocument}
      onRetry={doc.reloadList}
      onMove={readOnly || !can('move') ? undefined : doc.moveDocument}
      onNavigate={isMobile ? drawerHandlers.close : undefined}
    />
  );

  return (
    <>
      <Modal title="退出登录？" centered size="sm" opened={confirm} onClose={() => setConfirm(false)}>
        <Text size="sm" c="dimmed">
          保存当前改动后退出此浏览器。
        </Text>
        <Group justify="end" mt="lg">
          <Button variant="default" onClick={() => setConfirm(false)}>
            取消
          </Button>
          <Button color="red" loading={signingOut} onClick={handleSignOut}>
            确认退出
          </Button>
        </Group>
      </Modal>
      <AppShell
        header={{ height: HEADER_HEIGHT }}
        navbar={{
          width: 'clamp(270px, ' + width + 'px, 60vw)',
          breakpoint: 'md',
          collapsed: { mobile: true, desktop: navbarCollapsed },
        }}
        transitionDuration={resizing ? 0 : 200}
        padding={0}
      >
        <AppShell.Header className={classes.header} withBorder={false}>
          <Group
            className={classes.headerInner}
            px={isMobile ? 4 : 'sm'}
            gap={isMobile ? 2 : 'sm'}
            justify="space-between"
            wrap="nowrap"
          >
            <Group gap={isMobile ? 4 : 10} wrap="nowrap">
              <img src="/mark.svg" width={isMobile ? 22 : 28} alt="" />
              <ActionIcon
                variant="subtle"
                color="gray"
                onClick={toggleSidebar}
                aria-label={sidebarOpen ? '收起文档侧栏' : '打开文档侧栏'}
              >
                <PanelLeft size={19} />
              </ActionIcon>
              <div id="save-feedback" className={classes.feedback} />
            </Group>

            <Group className={classes.headerCenter} gap={isMobile ? 0 : 4} wrap="nowrap">
              <div id="comments" style={{ display: 'flex' }} />
              <div id="edit-history" style={{ display: 'flex' }} />
            </Group>

            <Group gap={isMobile ? 0 : 4} wrap="nowrap">
              <div id="readers" style={{ display: 'flex' }} />
              <Publish doc={doc} />
              {!readOnly && can('create') && (
                <ActionIcon
                  aria-label="新建"
                  title="新建文档"
                  variant="subtle"
                  color="gray"
                  disabled={readOnly}
                  loading={doc.creating}
                  onClick={doc.createDocument}
                >
                  <PlusIcon size={17} />
                </ActionIcon>
              )}

              <Actions doc={doc} admin={admin} spaces={spaces} onLogout={() => setConfirm(true)} />
            </Group>
          </Group>
        </AppShell.Header>

        <AppShell.Navbar className={classes.navbar} p="sm">
          {isMobile ? null : tree}
          <div role="separator" aria-label="调整侧栏宽度" aria-orientation="vertical"
            className={classes.resize}
            onPointerDown={e => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              setResizing(true);
            }}
            onPointerMove={e => {
              if (resizing && e.currentTarget.hasPointerCapture(e.pointerId))
                setWidth(Math.max(SIDEBAR_WIDTH, Math.min(e.clientX, window.innerWidth * 0.6)));
            }}
            onLostPointerCapture={() => setResizing(false)}
          />
        </AppShell.Navbar>

        <AppShell.Main style={{ height: '100dvh', minHeight: '100dvh', overflow: 'hidden' }}>
          <div className={classes.mainInner}>
            {!can('read') ? (
              <Center h="60vh">
                <Text c="dimmed">暂无文档访问权限</Text>
              </Center>
            ) : (
              <EditorPane
                noteId={doc.activeId ?? ''}
                key={doc.activeId + ':' + String(can('edit')) + ':' + String(can('board'))}
                readOnly={readOnly}
                ancestors={ancestors}
                onNavigate={doc.selectNote}
                activeStatus={doc.activeStatus}
                draft={doc.draft}
                activeError={doc.activeError}
                saveStatus={doc.saveStatus}
                saveError={doc.saveError}
                savedAt={doc.savedAt}
                dirty={doc.dirty}
                creating={doc.creating}
                onChange={doc.updateDraft}
                onRetry={() => doc.activeId && doc.selectNote(doc.activeId)}
                onSave={doc.saveNow}
                onCreate={readOnly ? () => {} : doc.createDocument}
              />
            )}
            <ErrorMessage text={doc.moveError && "移动未完成。" + doc.moveError} />
            <ErrorMessage text={doc.createError} />
          </div>
        </AppShell.Main>
      </AppShell>

      <Drawer
        opened={isMobile && drawerOpened}
        onClose={drawerHandlers.close}
        position="left"
        size={SIDEBAR_WIDTH}
        title="文档"
        hiddenFrom="md"
        padding="sm"
      >
        <div className={classes.drawerTree}>{isMobile ? tree : null}</div>
      </Drawer>
    </>
  );
}
