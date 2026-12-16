import { Menu } from '@mantine/core';
import { Archive, ArchiveRestore, Pin, PinOff } from 'lucide-react';
import type { NoteSummary } from '@ragdoc/contracts';
import { postJson } from '../../api/http.ts';
import { message } from '../../components/message.tsx';

type Article = Pick<NoteSummary, 'id' | 'organization' | 'mine'> & { received?: boolean };

export function ArticleMenu({ item, refresh }: { item: Article; refresh: () => void }) {
  const pinned = item.organization === 'pinned';
  const filed = item.organization === 'filed';
  async function change(organization: 'pinned' | 'filed' | 'normal') {
    try {
      await postJson('/api/library', { id: item.id, organization });
      refresh();
      const channel = new BroadcastChannel('ragdoc.library');
      channel.postMessage(item.id);
      channel.close();
    } catch (error) {
      message.error((error as Error).message);
    }
  }
  return (
    <>
      {!filed && (
        <Menu.Item leftSection={pinned ? <PinOff size={15} /> : <Pin size={15} />}
          onClick={() => change(pinned ? 'normal' : 'pinned')}>
          {pinned ? '取消置顶' : '置顶'}
        </Menu.Item>
      )}
      <Menu.Item leftSection={filed ? <ArchiveRestore size={15} /> : <Archive size={15} />}
        onClick={() => change(filed ? 'normal' : 'filed')}>
        {(item.received ?? item.mine === false)
          ? (filed ? '恢复到列表' : '从列表移除')
          : (filed ? '取消归档' : '归档')}
      </Menu.Item>
    </>
  );
}
