type Command = { replace: boolean; query?: string };
let current: { id: string; open: (cmd: Command) => void } | undefined;
let pending: { id: string; command: Command } | undefined;
const transfer = 'ragdoc.search.destination';

export function openFind(id: string, command: Command, crossSpace = false) {
  if (crossSpace) {
    sessionStorage.setItem(transfer, JSON.stringify({ id, command, expires: Date.now() + 30000 }));
  } else if (current?.id === id) current.open(command);
  else pending = { id, command };
}

export function bindFind(id: string, open: (cmd: Command) => void) {
  current = { id, open };
  const saved = sessionStorage.getItem(transfer);
  if (saved) {
    sessionStorage.removeItem(transfer);
    const item = JSON.parse(saved);
    if (item.id === id && item.expires > Date.now()) pending = item;
  }
  // 初次加载协作编辑器时可能重新挂载，保留请求直到最终视图就绪。
  const frame = requestAnimationFrame(() => {
    if (pending?.id === id && current?.open === open) {
      open(pending.command);
      pending = undefined;
    }
  });
  return () => {
    cancelAnimationFrame(frame);
    if (current?.open === open) current = undefined;
  };
}
