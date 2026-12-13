import { useCan } from './permissions.ts';
import { useMediaQuery } from '@mantine/hooks';
import { ChevronDown, Layers } from 'lucide-react';
import { useState } from 'react';
import { Alert, Button, Group, Menu, Modal, Stack, TextInput, Text } from '@mantine/core';
import { postJson } from '../../api/http.ts';
import { spaceId } from './api.ts';
export type Space = { id: string; name: string; role: 'owner' | 'editor' | 'reader' };

export function Spaces({ spaces, onManage }: { spaces: Space[]; onManage: () => void }) {
  const can = useCan();
  const compact = useMediaQuery('(max-width: 36em)');
  const [mode, setMode] = useState<'create' | 'join'>();
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = spaces.find((s) => s.id === spaceId);
  const go = (id?: string) => location.assign(id ? '/?space=' + encodeURIComponent(id) : '/');
  async function submit() {
    setBusy(true);
    try {
      const { id } = await postJson<{ id: string }>('/api/spaces', {
        op: mode,
        name: value,
        token: value.trim(),
      });
      go(id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Menu width={236} position="bottom-start" shadow="md">
        <Menu.Target>
          <Button
            size="compact-sm"
            variant="subtle"
            color="gray"
            aria-label="切换空间"
            maw="28vw"
            leftSection={compact ? null : <Layers size={15} />}
            rightSection={<ChevronDown size={13} />}
          >
            {compact ? (
              <Layers size={17} />
            ) : (
              <Text truncate size="sm" fw={600}>
                {active?.name ?? (spaceId ? '团队空间' : '个人空间')}
              </Text>
            )}
          </Button>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Label>当前 · {active?.name ?? '个人空间'}</Menu.Label>
          <Menu.Item onClick={() => go()}>个人空间</Menu.Item>
          {spaces.map((s) => (
            <Menu.Item key={s.id} onClick={() => go(s.id)}>
              {s.name} · {s.role === 'owner' ? '所有者' : s.role === 'editor' ? '编辑' : '只读'}
            </Menu.Item>
          ))}
          <Menu.Divider />
          {can('members') && active?.role === 'owner' && (
            <Menu.Item onClick={onManage}>管理空间成员</Menu.Item>
          )}
          {can('space') && <Menu.Item onClick={() => setMode('create')}>创建团队空间</Menu.Item>}
          {can('join') && <Menu.Item onClick={() => setMode('join')}>使用邀请码加入</Menu.Item>}
        </Menu.Dropdown>
      </Menu>
      <Modal
        opened={!!mode && can(mode === 'create' ? 'space' : 'join')}
        onClose={() => {
          setMode(undefined);
          setValue('');
          setError('');
        }}
        centered
        title={mode === 'join' ? '加入团队空间' : '创建团队空间'}
      >
        <Stack>
          <TextInput
            autoFocus
            maxLength={80}
            label={mode === 'join' ? '一次性邀请码' : '空间名称'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
          {error && <Alert color="red">{error}</Alert>}
          <Group justify="end">
            <Button disabled={!value.trim()} loading={busy} onClick={submit}>
              {mode === 'join' ? '加入' : '创建'}
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
