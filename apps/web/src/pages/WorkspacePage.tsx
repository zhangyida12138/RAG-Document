import { useState } from 'react';

import { AppShell, Box, Burger, Button, Drawer, Group, Text } from '@mantine/core';
import { useDisclosure, useMediaQuery } from '@mantine/hooks';
import { useNavigate } from 'react-router-dom';

import { logout } from '../api/auth.ts';
import { BrandMarkIcon, PlusIcon } from '../components/icons.tsx';
import { useSession } from '../features/auth/session.tsx';
import { DocumentTree } from '../features/notes/DocumentTree.tsx';
import { EditorPane } from '../features/notes/EditorPane.tsx';
import { SaveStatusIndicator } from '../features/notes/SaveStatusIndicator.tsx';
import { useDocument } from '../features/notes/useDocument.ts';
import classes from './WorkspacePage.module.css';

const HEADER_HEIGHT = 56;
const SIDEBAR_WIDTH = 300;
/** 与 AppShell navbar 的 breakpoint 对齐：Mantine md = 62em */
const MOBILE_QUERY = '(max-width: 62em)';

/**
 * 登录后的工作区：文档树（桌面侧栏 / 移动端抽屉）+ 居中编辑区。
 *
 * 会话守卫仍由路由层的 RequireAuth 负责，这里只做布局与文档交互，不碰跳转逻辑。
 */
export function WorkspacePage() {
  const { signOut } = useSession();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  const [navbarCollapsed, navbarHandlers] = useDisclosure(false);
  const [drawerOpened, drawerHandlers] = useDisclosure(false);
  const isMobile = useMediaQuery(MOBILE_QUERY);

  const doc = useDocument();

  const sidebarOpen = isMobile ? drawerOpened : !navbarCollapsed;

  function toggleSidebar() {
    if (isMobile) {
      drawerHandlers.toggle();
      return;
    }
    navbarHandlers.toggle();
  }

  async function handleSignOut() {
    setSigningOut(true);
    // 先把未保存的改动落库，再撤销会话，避免退出时丢掉最后一次输入
    await doc.saveNow();
    try {
      await logout();
    } catch {
      // 会话可能已过期：本地状态照常清掉，跳回登录页
    } finally {
      signOut();
      navigate('/login', { replace: true });
    }
  }

  const tree = (
    <DocumentTree
      notes={doc.notes}
      activeId={doc.activeId}
      status={doc.listStatus}
      errorMessage={doc.listError}
      creating={doc.creating}
      onSelect={doc.selectNote}
      onCreate={doc.createDocument}
      onRetry={doc.reloadList}
      onMove={doc.moveDocument}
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
          <Group
            className={classes.headerInner}
            px="sm"
            gap="sm"
            justify="space-between"
            wrap="nowrap"
          >
            <Group gap={10} wrap="nowrap">
              <Burger
                opened={sidebarOpen}
                onClick={toggleSidebar}
                size="sm"
                aria-label={sidebarOpen ? '收起文档侧栏' : '打开文档侧栏'}
              />
              <span className={classes.brandMark} aria-hidden="true">
                <BrandMarkIcon size={16} />
              </span>
              <Text size="sm" fw={600} className={classes.brandName}>
                RAG Document
              </Text>
            </Group>

            <Group gap="sm" wrap="nowrap">
              <Button
                size="compact-sm"
                variant="light"
                leftSection={<PlusIcon size={14} />}
                loading={doc.creating}
                onClick={doc.createDocument}
              >
                新建
              </Button>

              <Box visibleFrom="xs">
                <SaveStatusIndicator
                  compact
                  status={doc.saveStatus}
                  dirty={doc.dirty}
                  savedAt={doc.savedAt}
                  errorMessage={doc.saveError}
                />
              </Box>

              <Button
                variant="subtle"
                size="compact-sm"
                loading={signingOut}
                onClick={() => {
                  void handleSignOut();
                }}
              >
                退出登录
              </Button>
            </Group>
          </Group>
        </AppShell.Header>

        <AppShell.Navbar className={classes.navbar} p="sm">
          {isMobile ? null : tree}
        </AppShell.Navbar>

        <AppShell.Main style={{ height: '100dvh', minHeight: '100dvh', overflow: 'hidden' }}>
          <div className={classes.mainInner}>
            <EditorPane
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
              onCreate={doc.createDocument}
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
