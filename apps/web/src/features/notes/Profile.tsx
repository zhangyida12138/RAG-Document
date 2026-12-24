import { useState } from 'react';
import { Avatar, Button, FileButton, Group, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { Camera } from 'lucide-react';
import { DISPLAY_NAME_MAX_LENGTH, type PublicUser } from '@ragdoc/contracts';
import { postJson } from '../../api/http.ts';
import { useSession } from '../auth/session.tsx';

export function avatarUrl(key?: string | null) {
  return key ? '/api/auth/avatar?key=' + encodeURIComponent(key) : null;
}

async function crop(file: File) {
  if (file.size > 5 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw new Error('请选择不超过 5 MB 的 JPG、PNG 或 WebP 图片');
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#faf7ef';
    ctx.fillRect(0, 0, 192, 192);
    const { width, height } = bitmap;
    const side = Math.min(width, height);
    ctx.drawImage(bitmap, (width - side) / 2, (height - side) / 2, side, side, 0, 0, 192, 192);
    return canvas.toDataURL('image/jpeg', 0.86);
  } finally {
    bitmap.close();
  }
}

export function Profile() {
  const { state, signIn } = useSession();
  const user = state.status === 'authenticated' ? state.user : undefined;
  const [bio,setBio]=useState(user?.bio ?? '');
  const [name, setName] = useState(user?.displayName ?? '');
  const [avatar, setAvatar] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  if (state.status !== 'authenticated') return null;
  const src = avatar === undefined ? avatarUrl(user?.avatarKey) : avatar;

  async function run(file?: File) {
    if (busy || state.status !== 'authenticated') return;
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      if (file) {
        setAvatar(await crop(file));
      } else {
        const result = await postJson<{ user: PublicUser }>('/api/auth/profile', { displayName: name, avatar, bio });
        signIn(result.user, state.session);
        setAvatar(undefined);
        setName(result.user.displayName);
        setBio(result.user.bio ?? "");
        setSaved(true);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : '更新失败，请重试');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Stack>
      <Group>
        <Avatar size={72} radius="xl" src={src} alt="头像预览">{Array.from(name.trim())[0] ?? '我'}</Avatar>
        <Stack gap={4}>
          <FileButton accept="image/jpeg,image/png,image/webp" onChange={file => file && void run(file)}>
            {props => <Button {...props} disabled={busy} variant="light" leftSection={<Camera size={16} />}>更换头像</Button>}
          </FileButton>
          {src && <Button size="compact-xs" color="gray" variant="subtle" disabled={busy}
            onClick={() => { setAvatar(null); setSaved(false); }}>恢复默认头像</Button>}
        </Stack>
      </Group>
      <Text size="xs" c="dimmed">支持 JPG、PNG、WebP，最大 5 MB。图片会居中裁剪。</Text>
      <TextInput label="昵称" value={name} maxLength={DISPLAY_NAME_MAX_LENGTH} disabled={busy}
        onChange={event => { setName(event.currentTarget.value); setSaved(false); }} />
      <Textarea label="个人简介" placeholder="介绍一下自己" maxLength={200} minRows={3} value={bio}
        disabled={busy} onChange={e=>{setBio(e.currentTarget.value);setSaved(false)}}/>
      {error && <Text role="alert" c="red" size="sm">{error}</Text>}
      {saved && <Text role="status" size="sm">个人资料已保存</Text>}
      <Button loading={busy} disabled={!name.trim()} onClick={() => void run()}>保存资料</Button>
    </Stack>
  );
}
