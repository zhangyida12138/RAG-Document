import { Button, Stack, Text, Title } from '@mantine/core';
import { useNavigate } from 'react-router-dom';

export function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <main className="app-main">
      <Stack align="center" gap={8} maw={420}>
        <Title order={1} size="h2">
          页面不存在
        </Title>
        <Text size="sm" c="var(--app-muted)" ta="center">
          链接可能已失效，返回工作区或重新登录。
        </Text>
        <Button
          variant="light"
          onClick={() => {
            navigate('/', { replace: true });
          }}
        >
          返回工作区
        </Button>
      </Stack>
    </main>
  );
}
