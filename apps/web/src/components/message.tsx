import { Notification, Portal, Stack } from '@mantine/core';
import { CircleAlert } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';

type Notice = { id: number; text: string };
let notices: Notice[] = [];
let sequence = 0;
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish(next: Notice[]) {
  notices = next;
  listeners.forEach(listener => listener());
}
function dismiss(id: number) {
  publish(notices.filter(item => item.id !== id));
}

export const message = {
  error(text: string) {
    if (!text) return;
    const item = { id: ++sequence, text };
    publish([...notices.filter(n => n.text !== text).slice(-2), item]);
  },
};

export function ErrorMessage({ text }: { text?: string | null }) {
  useEffect(() => {
    if (text) message.error(text);
  }, [text]);
  return null;
}

function Toast({ item }: { item: Notice }) {
  useEffect(() => {
    const timer = window.setTimeout(() => dismiss(item.id), 5000);
    return () => clearTimeout(timer);
  }, [item.id]);
  return (
    <Notification role="alert" color="red" radius="md" withBorder
      icon={<CircleAlert size={18} />} onClose={() => dismiss(item.id)}
      closeButtonProps={{ 'aria-label': '关闭错误提示' }}
      style={{ pointerEvents: 'auto', overflowWrap: 'anywhere', boxShadow: 'var(--mantine-shadow-md)' }}>
      {item.text}
    </Notification>
  );
}

export function MessageHost() {
  const items = useSyncExternalStore(subscribe, () => notices);
  return (
    <Portal>
      <Stack gap="xs" style={{ position: 'fixed', top: 'max(16px, env(safe-area-inset-top))',
        left: '50%', transform: 'translateX(-50%)', zIndex: 10000,
        width: 'min(420px, calc(100vw - 24px))', pointerEvents: 'none' }}>
        {items.map(item => <Toast key={item.id} item={item} />)}
      </Stack>
    </Portal>
  );
}
