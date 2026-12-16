import { lazy, Suspense } from 'react';
import { Center, Loader } from '@mantine/core';
import { Route, Routes } from 'react-router-dom';

import { LoginPage } from '../features/auth/LoginPage.tsx';
import { RequireAuth } from '../features/auth/session.tsx';
import { NotFoundPage } from '../pages/NotFoundPage.tsx';
import { SharePage } from '../pages/SharePage.tsx';
const TrashPage = lazy(() => import('../pages/TrashPage.tsx'));
const LibraryPage = lazy(() => import('../pages/LibraryPage.tsx'));
const AdminPage = lazy(() => import('../pages/AdminPage.tsx'));
const WorkspacePage = lazy(async () => ({
  default: (await import('../pages/WorkspacePage.tsx')).WorkspacePage,
}));

/**
 * 路由表：
 * - /login 登录页（唯一的公开入口）；
 * - / 受保护的目标页，未登录会被带回 /login?returnTo=…；
 * - 其余路径 404，避免登录后落到空白页。
 */
export function AppRouter() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/share/:token" element={<RequireAuth><SharePage /></RequireAuth>} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <Suspense
              fallback={
                <Center h="100dvh">
                  <Loader />
                </Center>
              }
            >
              <WorkspacePage />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route
        path="/admin"
        element={
          <RequireAuth>
            <Suspense fallback={<Loader />}>
              <AdminPage />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route
        path="/library"
        element={
          <RequireAuth>
            <Suspense fallback={<Loader />}>
              <LibraryPage />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route
        path="/trash"
        element={
          <RequireAuth>
            <Suspense fallback={<Loader />}>
              <TrashPage />
            </Suspense>
          </RequireAuth>
        }
      />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
