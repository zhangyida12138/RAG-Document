import { useState } from 'react';
import { Button, Menu, Modal, Text } from '@mantine/core';
import { postJson } from '../../api/http.ts';
import { settleChanges } from './live.ts';
import { useCan } from './permissions.ts';
import type { UseDocumentResult } from './useDocument.ts';

export function Publish({ doc }: { doc: UseDocumentResult }) {
  const item = doc.notes.find((n) => n.id === doc.activeId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const can = useCan();
  if (!item?.mine || !doc.draft?.liveId) return null;
  const id = item.id;
  async function update(change: object) {
    setBusy(true);
    try {
      if (!(await doc.saveNow()) || !(await settleChanges()))
        throw Error('仍有内容等待保存，请恢复连接后重试');
      await postJson('/api/library', { id, ...change });
      doc.reloadList();
      const channel = new BroadcastChannel('ragdoc.library');
      channel.postMessage(id);
      channel.close();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const status = item.published ? (item.visible ? '已发布' : '仅自己') : '草稿';
  if (!can('publish'))
    return (
      <Text size="xs" c="dimmed">
        {status}
      </Text>
    );
  return (
    <>
      {!item.published ? (
        <Button
          loading={busy}
          size="compact-sm"
          variant="light"
          title={item.visible ? '发布给已有权限的成员' : '发布后仍仅自己可见'}
          onClick={() => update({ published: true })}
        >
          发布
        </Button>
      ) : (
        <Menu position="bottom-end" shadow="sm">
          <Menu.Target>
            <Button loading={busy} size="compact-sm" variant="subtle" color="gray">
              {status}
            </Button>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item onClick={() => update({ visible: !item.visible })}>
              {item.visible ? '仅自己可见' : '对已授权成员可见'}
            </Menu.Item>
            <Menu.Item color="red" onClick={() => update({ published: false })}>
              撤回为草稿
            </Menu.Item>
          </Menu.Dropdown>
        </Menu>
      )}
      <Modal title="发布设置" opened={!!error} onClose={() => setError('')}>
        {error}
      </Modal>
    </>
  );
}
