import { PageLoading } from '../components/PageLoading.tsx';
import { useEffect, useState } from 'react';
import { Button, Center, Stack, Text } from '@mantine/core';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { claimShare } from '../features/notes/api.ts';

export function SharePage() {
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void claimShare(token).then(({ noteId, spaceId }) => {
      if (!active) return;
      const space = spaceId ? '?space=' + encodeURIComponent(spaceId) : '';
      navigate('/' + space + '#' + encodeURIComponent(noteId), { replace: true });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [token, navigate]);

  return <Center mih="80dvh"><Stack align="center">
    {failed ? <>
      <Text>无法打开文章，链接可能已过期或文章已停止分享。</Text>
      <Button component={Link} to="/">返回工作区</Button>
    </> : <PageLoading compact />}
  </Stack></Center>;
}
