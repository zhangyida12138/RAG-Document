import { PanelLeft, LogOut } from 'lucide-react';
import { settleChanges } from '../features/notes/live.ts';
import type { Space } from '../features/notes/Spaces.tsx';
import { spaceId } from '../features/notes/api.ts';
import { requestJson } from '../api/http.ts';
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
  const { signOut } = useSession();

  const [signingOut, setSigningOut] = useState(false);

  const [navbarCollapsed, setNavbarCollapsed] = useLocalStorage({
    key: 'ragdoc.sidebar.hidden',
    defaultValue: false,
  });
  const [drawerOpened, drawerHandlers] = useDisclosure(false);
  const isMobile = useMediaQuery(MOBILE_QUERY);

  const doc = useDocument();
  const [admin, setAdmin] = useState(false);
  const [spaces, setSpaces] = useState<Space[]>([]);
  useEffect(() => {
    void requestJson<{ spaces: Space[]; admin: boolean }>('/api/spaces')
      .then((r) => {
        setSpaces(r.spaces);
        setAdmin(r.admin);
      })
      .catch(() => setSpaces([]));
  }, []);
  const readOnly = !!spaceId && !spaces.some((s) => s.id === spaceId && s.role !== 'reader');

  useEffect(() => {
    document.title = (doc.draft?.title || '工作区') + ' · RAG Document';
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
      window.alert('仍有内容等待保存，请恢复网络后再退出。');
      return;
    }
    try {
      await logout();
    } catch {
      // 会话可能已过期：本地状态照常清掉，跳回登录页
    } finally {
      signOut();
      location.replace('/login');
    }
  }

  const tree = (
    <DocumentTree
      readOnly={readOnly}
      notes={doc.notes}
      activeId={doc.activeId}
      status={doc.listStatus}
      errorMessage={doc.listError}
      creating={doc.creating}
      onSelect={doc.selectNote}
      onCreate={readOnly ? () => {} : doc.createDocument}
      onRetry={doc.reloadList}
      onMove={readOnly ? undefined : doc.moveDocument}
      onNavigate={isMobile ? drawerHandlers.close : undefined}
    />
  );

  return (
    <>
      <AppShell
        header={{ height: HEADER_HEIGHT }}
        navbar={{
          width: SIDEBAR_WIDTH,
          breakpoint: 'md',
          collapsed: { mobile: true, desktop: navbarCollapsed },
        }}
        padding={0}
      >
        <AppShell.Header className={classes.header} withBorder={false}>
          <Group className={classes.headerInner} px="sm" gap="sm" justify="space-between" wrap="nowrap">
            <Group gap={10} wrap="nowrap">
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

            <Group gap={4} wrap="nowrap">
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

              <Actions doc={doc} admin={admin} spaces={spaces} />
              <ActionIcon
                title="退出登录"
                aria-label="退出登录"
                color="gray"
                variant="subtle"
                loading={signingOut}
                onClick={handleSignOut}
              >
                <LogOut size={17} />
              </ActionIcon>
            </Group>
          </Group>
        </AppShell.Header>

        <AppShell.Navbar className={classes.navbar} p="sm">
          {isMobile ? null : tree}
        </AppShell.Navbar>

        <AppShell.Main style={{ height: '100dvh', minHeight: '100dvh', overflow: 'hidden' }}>
          <div className={classes.mainInner}>
            <EditorPane
              key={doc.activeId}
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
              onSave={doc.saveNow}
              onCreate={readOnly ? () => {} : doc.createDocument}
            />
            {doc.createError === null ? null : (
              <Text size="xs" c="var(--mantine-color-red-6)" ta="center" pb="xs" role="alert">
                {doc.createError}
              </Text>
            )}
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
