import { lazy, Suspense } from 'react';
import { Center, Loader } from '@mantine/core';
import { Route, Routes } from 'react-router-dom';

import { LoginPage } from '../features/auth/LoginPage.tsx';
import { RequireAuth } from '../features/auth/session.tsx';
import { NotFoundPage } from '../pages/NotFoundPage.tsx';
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
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
