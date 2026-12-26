import { lazy, Suspense, useLayoutEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { PageLoading } from '../components/PageLoading.tsx';
import { LoginPage } from '../features/auth/LoginPage.tsx';
import { RequireAuth } from '../features/auth/session.tsx';
import { NotFoundPage } from '../pages/NotFoundPage.tsx';
import { SharePage } from '../pages/SharePage.tsx';
import { ConsentPage } from '../pages/OAuth.tsx';

const TrashPage = lazy(() => import('../pages/TrashPage.tsx'));
const LibraryPage = lazy(() => import('../pages/LibraryPage.tsx'));
const AdminPage = lazy(() => import('../pages/AdminPage.tsx'));
const WorkspacePage = lazy(async () => ({
  default: (await import('../pages/WorkspacePage.tsx')).WorkspacePage,
}));

const titles: Record<string, string> = {
  '/': '工作区',
  '/login': '登录',
  '/oauth/authorize': '应用授权',
  '/library': '我的知识库',
  '/trash': '回收站',
  '/admin': '后台管理',
};

export function AppRouter() {
  const { pathname, search } = useLocation();
  useLayoutEffect(() => {
    const path = pathname.replace(/\/+$/, '') || '/';
    document.title = titles[path] ?? (path.startsWith('/share/') ? '分享文档' : '页面不存在');
  }, [pathname]);

  return (
    <>
      <div key={pathname + search} className="route-progress" aria-hidden="true" />
      <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/oauth/authorize" element={<RequireAuth><ConsentPage key={search}/></RequireAuth>} />
          <Route path="/share/:token" element={<RequireAuth><SharePage /></RequireAuth>} />
          <Route path="/" element={<RequireAuth><WorkspacePage key={search} /></RequireAuth>} />
          <Route path="/admin" element={<RequireAuth><AdminPage /></RequireAuth>} />
          <Route path="/library" element={<RequireAuth><LibraryPage /></RequireAuth>} />
          <Route path="/trash" element={<RequireAuth><TrashPage /></RequireAuth>} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </>
  );
}
