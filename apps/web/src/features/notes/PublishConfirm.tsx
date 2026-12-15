import { Button, Group, Modal, Stack, Text } from '@mantine/core';

type Props = {
  name: string;
  visible: boolean;
  folder?: boolean;
  busy: boolean;
  cancel: () => void;
  confirm: () => void;
};

export function PublishConfirm({ name, visible, folder, busy, cancel, confirm }: Props) {
  return (
    <Modal opened centered title="确认发布" onClose={cancel} withCloseButton={!busy}
      closeOnEscape={!busy} closeOnClickOutside={!busy}>
      <Stack>
        <Text style={{ overflowWrap: 'anywhere' }}>确定发布「{name}」吗？</Text>
        <Text size="sm" c="dimmed">
          {visible ? '发布后，已获得访问权限的成员可以查看。' : '发布后仍仅自己可见。'}
          {folder && '目录中的草稿不会一同发布。'}
        </Text>
        <Group justify="flex-end">
          <Button data-autofocus variant="default" disabled={busy} onClick={cancel}>取消</Button>
          <Button loading={busy} onClick={confirm}>确认发布</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
