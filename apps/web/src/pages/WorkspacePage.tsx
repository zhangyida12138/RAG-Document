import { PageLoading } from '../components/PageLoading.tsx';
import { message, ErrorMessage } from '../components/message.tsx';
import { Publish } from '../features/notes/Publish.tsx';
import { Modal } from '@mantine/core';
import { Permissions, useCan } from '../features/notes/permissions.ts';
import type { AccessPolicy, Permission } from '@ragdoc/contracts';
import { Center, Button } from '@mantine/core';
import { QuickLinks, useNavigation, TabsBar, SplitControl, SecondPane, embedded } from '../features/notes/Navigation.tsx';
import { UndoArchive } from '../features/notes/UndoArchive.tsx';
import ui from '../features/notes/WorkspaceTools.module.css';
import { PanelLeft, Star, Maximize2, Minimize2, Ellipsis, Trash2 } from 'lucide-react';
import { settleChanges } from '../features/notes/live.ts';
import type { Space } from '../features/notes/Spaces.tsx';
import { currentSpaceId } from '../features/notes/api.ts';
import { ApiError, requestJson } from '../api/http.ts';
import { Actions } from '../features/notes/Actions.tsx';
import { useState, useEffect } from 'react';

import { AppShell, ActionIcon, Group, Text } from '@mantine/core';
import { useDisclosure, useMediaQuery, useLocalStorage } from '@mantine/hooks';

import { logout } from '../api/auth.ts';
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
    let pending: AbortController | undefined;
    async function load() {
      pending?.abort();
      pending = new AbortController();
      const { signal } = pending;
      try {
        const result = await requestJson<State>('/api/spaces', {signal});
        if (!signal.aborted) {
          setState((prev) => (JSON.stringify(prev) === JSON.stringify(result) ? prev : result));
          setFailed(false);
        }
      } catch (error) {
        if (signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          location.replace('/login');
          return;
        }
        setFailed(true);
        message.error('工作区加载失败，请重试');
      } finally {
        if (!signal.aborted) pending=undefined;
      }
    }
    void load();
    const timer = setInterval(() => { if (!document.hidden && !pending) void load(); }, 15000);
    window.addEventListener('focus', load);
    return () => {
      pending?.abort();
      clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, []);
  if (!state)
    return (
      <Center h="100dvh">
        {failed ? <Button onClick={() => location.reload()}>重新加载工作区</Button> : <PageLoading />}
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
  const nav=useNavigation(doc);
  const [focus,setFocus]=useState(false);
  const [sheet,setSheet]=useState(false);
  const active=nav.byId(doc.activeId??'');
  const starred = !!active && nav.stars.includes(active.id);
  const starLabel = nav.starFailed ? '重试加载收藏' : starred ? '取消收藏' : '收藏文档';
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(e.isComposing || e.defaultPrevented || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      if((e.ctrlKey||e.metaKey)&&e.shiftKey&&e.code==='Period'&&!embedded){e.preventDefault();setFocus(f=>!f)}
      if(e.key==='Escape'){setSheet(false);drawerHandlers.close();setFocus(false)}
    }
    window.addEventListener('keydown',key);
    return ()=>window.removeEventListener('keydown',key);
  },[drawerHandlers]);
  useEffect(()=>{setSheet(false);drawerHandlers.close()},[doc.activeId]);
  useEffect(() => {
    if (!can('read')) return;
    const channel = new BroadcastChannel('ragdoc.library');
    channel.onmessage = () => doc.reloadList();
    return () => channel.close();
  }, [doc.reloadList, can]);
  const spaceId = currentSpaceId();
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
    if (!(await nav.flush()) || !(await doc.saveNow()) || !(await settleChanges())) {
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
      beforeDelete={async () => (await nav.flush()) && (await doc.saveNow()) && (await settleChanges())}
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
        header={{ height: embedded ? 0 : HEADER_HEIGHT }}
        navbar={{
          width: isMobile ? 282 : 'clamp(270px, ' + width + 'px, 60vw)',
          breakpoint: 'md',
          collapsed: { mobile: !drawerOpened || embedded, desktop: navbarCollapsed || focus || embedded },
        }}
        transitionDuration={resizing ? 0 : 200}
        padding={0}
      >
        <AppShell.Header className={classes.header} withBorder={false} style={embedded?{display:'none'}:undefined}>
          <div className={classes.headerInner}>
            {!focus && <ActionIcon variant="subtle" color="gray" onClick={toggleSidebar}
              aria-label={sidebarOpen ? '收起文档侧栏' : '打开文档侧栏'}><PanelLeft size={18}/></ActionIcon>}
            <div className={classes.trail}>
              {!isMobile && ancestors.map(n=><button key={n.id} disabled={n.folder} onClick={()=>doc.selectNote(n.id)}>{n.name||n.title}　/</button>)}
              <Text size="sm" fw={550} truncate>{doc.draft?.title || active?.name || '工作区'}</Text>
            </div>
            {active && !focus && (
              <button type="button" className={classes.favorite} title={starLabel}
                aria-label={starLabel} aria-pressed={starred} disabled={nav.starBusy} onClick={nav.toggleStar}>
                <Star size={17} fill={starred ? 'currentColor' : 'none'} />
                <span>{nav.starFailed ? '重试' : starred ? '已收藏' : '收藏'}</span>
              </button>
            )}
            <div id="save-feedback" className={classes.feedback}/>
            <div style={{flex:1}}/>
            <div id="readers" hidden={focus}/>
            {focus && <ActionIcon aria-label="退出专注模式" variant="subtle" onClick={()=>setFocus(false)}><Minimize2 size={17}/></ActionIcon>}
            {!focus && isMobile && <ActionIcon aria-label="文档操作" variant="subtle" color="gray" onClick={()=>setSheet(!sheet)}><Ellipsis size={20}/></ActionIcon>}
            {isMobile && sheet && !focus && <button aria-label="关闭文档操作" className={classes.scrim} onClick={()=>setSheet(false)}/>}
            <div className={classes.controls} data-sheet={sheet || undefined} hidden={focus} onClick={e=>{
              if(isMobile && (e.target as HTMLElement).closest('button') && !(e.target as HTMLElement).closest('[aria-haspopup]')) setSheet(false);
            }}>
              <div id="comments"/><div id="edit-history"/>
              {!embedded && <SplitControl nav={nav}/>}
              <ActionIcon variant="subtle" color="gray" title="专注模式" aria-label="专注模式" onClick={()=>setFocus(true)}><Maximize2 size={16}/></ActionIcon>
              <Publish doc={doc}/>
              <Actions doc={doc} admin={admin} spaces={spaces} onLogout={() => setConfirm(true)} />
            </div>
          </div>
        </AppShell.Header>
        {isMobile && drawerOpened && <button className={classes.backdrop} aria-label="关闭侧栏" onClick={drawerHandlers.close}/>}
        <AppShell.Navbar className={classes.navbar} p="sm" inert={!sidebarOpen || focus || embedded}>
          <div className={classes.navTop}>
            <div id="workspace-nav" className={classes.space}><img src="/mark.svg" alt="" width={26}/></div>
            {can('read') && <QuickLinks nav={nav} doc={doc} create={!readOnly && can('create')} go={drawerHandlers.close}/>}
          </div>
          <div className={classes.tree}>{tree}</div>
          <div className={classes.bottom}>
            {can('read') && can('restore') && <a className={ui.nav} href="/trash" target="_blank" rel="noopener"><Trash2 size={16}/>回收站</a>}
            <div id="account-nav"/>
          </div>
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
            {!focus && <TabsBar nav={nav} doc={doc}/>}
            <div className={ui.panes}><div className={ui.primary}>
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
                activeStatus={!doc.activeId && doc.listStatus === 'loading' ? 'loading' : doc.activeStatus}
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
            </div><SecondPane nav={nav}/></div>
            <UndoArchive refresh={doc.reloadList}/>
            <ErrorMessage text={doc.moveError && "移动未完成。" + doc.moveError} />
            <ErrorMessage text={doc.createError} />
          </div>
        </AppShell.Main>
      </AppShell>


    </>
  );
}
