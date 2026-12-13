import { Avatar, Popover, Portal, Stack, Text, Group, UnstyledButton, ScrollArea } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import type { Reader } from './live.ts';

export function Readers({ online }: { online: Reader[] }) {
  const compact = useMediaQuery('(max-width: 650px)');
  if (!online.length) return null;
  const limit = compact ? 1 : 4;
  function avatar(p: Reader) {
    return (
      <Avatar
        key={p.number}
        size={26}
        radius="xl"
        color={p.self ? 'blue' : ['violet', 'teal', 'orange', 'cyan'][p.number % 4]}
        title={p.name}
      >
        {Array.from(p.name.trim())[0] ?? '我'}
      </Avatar>
    );
  }
  return (
    <Portal target="#readers">
      <Popover width={250} position="bottom-end" shadow="md" withinPortal>
        <Popover.Target>
          <UnstyledButton aria-label={'正在阅读 · ' + online.length + ' 个窗口'} style={{ display: 'flex' }}>
            <Avatar.Group spacing={6}>
              {online.slice(0, limit).map(avatar)}
              {online.length > limit && (
                <Avatar size={26} radius="xl">
                  +{online.length - limit}
                </Avatar>
              )}
            </Avatar.Group>
          </UnstyledButton>
        </Popover.Target>
        <Popover.Dropdown>
          <Text size="sm" fw={600} mb="xs">
            正在阅读 · {online.length} 个窗口
          </Text>
          <ScrollArea.Autosize mah={280}>
            <Stack gap="xs">
              {online.map((p, i) => (
                <Group key={p.number} gap="xs" wrap="nowrap">
                  {avatar(p)}
                  <Text size="sm" truncate>
                    {p.name}
                  </Text>
                  <Text size="xs" c="dimmed" ml="auto" style={{ whiteSpace: 'nowrap' }}>
                    {p.self ? '当前窗口' : p.sameAccount ? '我的其他窗口' : '窗口 ' + (i + 1)}
                  </Text>
                </Group>
              ))}
            </Stack>
          </ScrollArea.Autosize>
        </Popover.Dropdown>
      </Popover>
    </Portal>
  );
}
