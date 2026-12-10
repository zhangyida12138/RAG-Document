import { useState } from 'react';
import { Button, Group, Stack, Text, Title } from '@mantine/core';
import { useNavigate } from 'react-router-dom';

import { logout } from '../api/auth.ts';
import { BrandMarkIcon } from '../components/icons.tsx';
import { useSession } from '../features/auth/session.tsx';

/**
 * 登录后的落点页（占位）。
 * 文档树 / 编辑器 / 协作入口在后续步骤接入，这里只负责证明会话可用并能撤销。
 */
export function WorkspacePage() {
  const { state, signOut } = useSession();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  const user = state.status === 'authenticated' ? state.user : null;

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await logout();
    } catch {
      // 会话可能已过期：本地状态照常清掉，跳回登录页
    } finally {
      signOut();
      navigate('/login', { replace: true });
    }
  }

  return (
    <div className="app-shell">
      <header className="app-glass app-topbar">
        <Group justify="space-between" gap="sm" wrap="nowrap">
          <Group gap={8} wrap="nowrap">
            <span aria-hidden="true" style={{ display: 'grid', placeItems: 'center', color: '#24986f' }}>
              <BrandMarkIcon />
            </span>
            <Text size="sm" fw={600}>
              RAG Document
            </Text>
          </Group>
          <Group gap="sm" wrap="nowrap">
            <Text size="sm" c="var(--app-muted)" visibleFrom="xs">
              {user === null ? '' : user.email}
            </Text>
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
      </header>

      <main className="app-main">
        <Stack align="center" gap={6} maw={460}>
          <Title order={2} size="h3">
            {user === null ? '已登录' : `欢迎回来，${user.displayName}`}
          </Title>
          <Text size="sm" c="var(--app-muted)" ta="center">
            会话已建立。文档树、块编辑器和协作入口将在这里加载。
          </Text>
        </Stack>
      </main>
    </div>
  );
}
