import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Center, Loader, Stack, Text } from '@mantine/core';
import { Navigate, useLocation } from 'react-router-dom';
import type { PublicUser } from '@ragdoc/contracts';

import { fetchSession } from '../../api/auth.ts';
import type { SessionSummary } from '../../api/auth.ts';
import { buildLoginPath } from '../../app/paths.ts';

export type SessionState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  | { status: 'authenticated'; user: PublicUser; session: SessionSummary | null };

export type SessionContextValue = {
  state: SessionState;
  signIn: (user: PublicUser, session: SessionSummary | null) => void;
  signOut: () => void;
  refresh: () => Promise<void>;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  const refresh = useCallback(async () => {
    try {
      const current = await fetchSession();
      setState(
        current === null
          ? { status: 'anonymous' }
          : { status: 'authenticated', user: current.user, session: current.session },
      );
    } catch {
      // 后端未启动 / 代理不可达：按未登录处理，登录页会在提交时给出可重试的错误提示。
      setState({ status: 'anonymous' });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signIn = useCallback((user: PublicUser, session: SessionSummary | null) => {
    setState({ status: 'authenticated', user, session });
  }, []);

  const signOut = useCallback(() => {
    setState({ status: 'anonymous' });
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({ state, signIn, signOut, refresh }),
    [state, signIn, signOut, refresh],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (value === null) {
    throw new Error('useSession 必须在 SessionProvider 内使用');
  }
  return value;
}

/** 会话探测中的占位：避免受保护内容先闪一下再跳走。 */
export function SessionGateLoading() {
  return (
    <Center mih="60vh" role="status" aria-live="polite">
      <Stack align="center" gap="xs">
        <Loader size="sm" />
        <Text size="sm" c="var(--app-muted)">
          正在恢复会话…
        </Text>
      </Stack>
    </Center>
  );
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const { state } = useSession();
  const location = useLocation();

  if (state.status === 'loading') {
    return <SessionGateLoading />;
  }
  if (state.status === 'anonymous') {
    const returnTo = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={buildLoginPath(returnTo)} replace />;
  }
  return <>{children}</>;
}
