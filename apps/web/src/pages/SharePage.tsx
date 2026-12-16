import { useEffect, useState } from 'react';
import { Button, Center, Loader, Stack, Text } from '@mantine/core';
import { useParams } from 'react-router-dom';
import { claimShare } from '../features/notes/api.ts';

export function SharePage() {
  const { token = '' } = useParams();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void claimShare(token).then(({ noteId, spaceId }) => {
      if (!active) return;
      // 工作区在模块加载时读取空间参数，完整导航以重新加载授权后的文档树。
      const space = spaceId ? '?space=' + encodeURIComponent(spaceId) : '';
      location.replace('/' + space + '#' + encodeURIComponent(noteId));
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [token]);

  return <Center mih="80dvh"><Stack align="center">
    {failed ? <>
      <Text>无法打开文章，链接可能已过期或文章已停止分享。</Text>
      <Button component="a" href="/">返回工作区</Button>
    </> : <Loader aria-label="正在打开原文" />}
  </Stack></Center>;
}
