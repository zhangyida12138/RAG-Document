import { message } from '../../components/message.tsx';
import { useState } from 'react';
import { Button, Stack, Text, PasswordInput, Alert } from '@mantine/core';
import { postJson } from '../../api/http.ts';
export function AccountPassword() {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  async function submit() {
    if (password !== confirm) return message.error('两次输入的新密码不一致');
    setBusy(true);
    try {
      await postJson('/api/auth/password', { current, password });
      setDone(true);
      setPassword('');
      setConfirm('');
      setCurrent('');
    } catch (e) {
      message.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (done) return <Alert color="teal">密码已更新，其他登录会话已退出。</Alert>;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <Stack>
        <PasswordInput
          label="当前密码"
          autoComplete="current-password"
          required
          value={current}
          onChange={(e) => setCurrent(e.currentTarget.value)}
        />
        <PasswordInput
          label="新密码"
          autoComplete="new-password"
          required
          description="10 至 200 个字符"
          minLength={10}
          maxLength={200}
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
        />
        <PasswordInput
          label="确认新密码"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={(e) => setConfirm(e.currentTarget.value)}
        />
        <Text size="xs" c="dimmed">
          其他浏览器和设备将退出登录，请先保存改动。
        </Text>
        <Button type="submit" loading={busy}>
          更新密码
        </Button>
      </Stack>
    </form>
  );
}
