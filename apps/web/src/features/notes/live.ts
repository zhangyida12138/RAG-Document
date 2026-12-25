import { Awareness, removeAwarenessStates } from 'y-protocols/awareness';
import { useSession } from '../auth/session.tsx';
import { acknowledge, appendEdit, pendingNotes, recover, subscribeDrafts, type Edit } from './pendingDrafts.ts';
import { useEffect, useState, useSyncExternalStore } from 'react';
import * as Y from 'yjs';

// 文档切换后也跟踪尚未收到服务端提交确认的编辑，退出前等待所有页面。
const pendingRooms = new Set<() => void>();
export async function settleChanges() {
  const limit = Date.now() + 5000;
  for (const flush of pendingRooms) flush();
  while (pendingRooms.size && Date.now() < limit) await new Promise((resolve) => setTimeout(resolve, 60));
  return pendingRooms.size === 0;
}
type Room = { awareness: Awareness; doc: Y.Doc; role: string; board: boolean };
export function readerColor(slot: number) {
  return 'hsl(' + ((slot * 137.508 + 209) % 360) + ', 65%, 46%)';
}
export type Reader = { slot: number; avatarKey?: string | null; number: number; name: string; self: boolean; sameAccount: boolean };
type State = { room?: Room; status: string; online: Reader[]; pending: boolean; blocked?: boolean; warning?: boolean; exportDraft?: () => void };
const initial: State = { status: '正在连接…', online: [], pending: false };
const bytes = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

export function useLive(id?: string) {
  const session = useSession().state;
  const user = session.status === 'authenticated' ? session.user.id : '';
  const pending = useSyncExternalStore(subscribeDrafts, () => pendingNotes(user));
  const [attempt, restart] = useState(0);
  const [state, setState] = useState<State>(initial);
  useEffect(() => {
    setState(initial);
    if (!id || !user) return;
    const scope = user + '/' + id;
    const warn = () => report({ warning: true });
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    let cursorTimer = 0;
    let socket: WebSocket;
    const notify = () => {
      if (!ready || cursorTimer || disposed) return;
      cursorTimer = window.setTimeout(() => {
        cursorTimer = 0;
        if (ready && socket.readyState === WebSocket.OPEN)
          socket.send(JSON.stringify({ cursor: awareness.getLocalState()?.cursor ?? null }));
      }, 90);
    };
    awareness.on('update', notify);
    let retry = 0,
      timer = 0,
      watchdog = 0;
    let stateReadOnly = false;
    let disposed = false,
      ready = false,
      blocked = false;
    let queue: Edit[] = [];
    let flight: Edit[] | undefined;
    let recovered = false;
    const dirty = () => Boolean(queue.length || flight);
    function protect(event: BeforeUnloadEvent) {
      if (dirty()) {
        event.preventDefault();
        event.returnValue = '';
      }
    }
    function report(patch: Partial<State>) {
      if (!disposed) setState((last) => ({ ...last, ...patch, pending: dirty() }));
    }
    function flush() {
      if (!ready || flight || !queue.length || socket.readyState !== WebSocket.OPEN) return;
      flight = queue;
      queue = [];
      socket.send(new Uint8Array(Y.mergeUpdates(flight.map(e => e.update))));
    }
    function changed(update: Uint8Array, origin: unknown) {
      if (origin === 'remote' || blocked || disposed || stateReadOnly) return;
      pendingRooms.add(flush);
      const edit = { key: crypto.randomUUID(), scope, update };
      queue.push(edit);
      void appendEdit(edit).catch(warn);
      if (queue.length === 1) {
        report({ status: ready ? '正在保存…' : '离线 · 待保存' });
        timer = window.setTimeout(flush, 65);
      }
    }
    function finish() {
      pendingRooms.delete(flush);
      clearTimeout(cursorTimer);
      awareness.off('update', notify);
      awareness.destroy();
      clearTimeout(retry);
      clearTimeout(watchdog);
      clearTimeout(timer);
      window.removeEventListener('beforeunload', protect);
      doc.off('update', changed);
      socket?.close();
    }
    function connect() {
      socket = new WebSocket(
        (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/api/live/' + id,
      );
      const heartbeat = () => {
        clearTimeout(watchdog);
        watchdog = window.setTimeout(() => socket.close(), 16000);
      };
      heartbeat();
      socket.onmessage = (event) => {
        heartbeat();
        const msg = JSON.parse(event.data);
        if (msg.commentsChanged || (msg.initial && ready === false))
          window.dispatchEvent(new CustomEvent('ragdoc:comments', { detail: id }));
        if (msg.initial) {
          if (msg.userId !== user) return socket.close(4003);
          Y.applyUpdate(doc, bytes(msg.initial), 'remote');
          stateReadOnly = msg.role === 'reader';
          if (stateReadOnly && dirty()) {
            socket.close(4003);
            return;
          }
          if (!recovered && !stateReadOnly) {
            recovered = true;
            for (const edit of queue) Y.applyUpdate(doc, edit.update, 'remote');
            if (dirty()) pendingRooms.add(flush);
          }
          ready = true;
          report({
            room: { awareness, doc, role: msg.role, board: msg.board },
            status: dirty() ? '正在保存…' : '已同步',
          });
          flush();
        }
        if (msg.left) removeAwarenessStates(awareness, [-msg.left], 'remote');
        if (msg.number) {
          const key = -msg.number;
          awareness.states.set(key, {
            cursor: msg.cursor,
            user: { name: msg.name, color: readerColor(msg.slot ?? msg.number) },
          });
          awareness.meta.set(key, { clock: 0, lastUpdated: Date.now() });
          awareness.emit('change', [{ added: [], updated: [key], removed: [] }, 'remote']);
        }
        if (msg.online) report({ online: msg.online });
        if (msg.update) Y.applyUpdate(doc, bytes(msg.update), 'remote');
        if (msg.iconChanged) {
          const channel = new BroadcastChannel('ragdoc.library');
          channel.postMessage(id);
          channel.close();
        }
        if (msg.ack && flight) {
          void acknowledge(flight).catch(warn);
          flight = undefined;
          if (!dirty()) pendingRooms.delete(flush);
          if (!dirty() && disposed) return finish();
          report({ status: dirty() ? '正在保存…' : '已保存' });
          flush();
        }
      };
      socket.onclose = (event) => {
        ready = false;
        removeAwarenessStates(
          awareness,
          [...awareness.states.keys()].filter((k) => k < 0),
          'remote',
        );
        clearTimeout(watchdog);
        if (flight) queue.unshift(...flight);
        flight = undefined;
        if (disposed && !dirty()) return;
        if ([4003, 4009].includes(event.code)) {
          blocked = true;
          report({
            blocked: true,
            exportDraft: event.code === 4009 && recovered && dirty() ? () => {
              const url = URL.createObjectURL(new Blob([new Uint8Array(Y.encodeStateAsUpdate(doc))]));
              const link = document.createElement('a');
              link.href = url;
              link.download = id + '.yjs';
              link.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            } : undefined,
            online: [],
            status: event.code === 4003 ? '权限已变化，请刷新页面' : '文档超限或格式异常，保存失败',
          });
          if (disposed) finish();
          return;
        }
        report({ status: dirty() ? '离线 · 待保存' : '正在重新连接…', online: [] });
        retry = window.setTimeout(connect, 1500);
      };
    }
    doc.on('update', changed);
    window.addEventListener('beforeunload', protect);
    void recover(scope, warn).then(edits => {
      if (disposed) return;
      queue = edits;
      if (dirty()) {
        pendingRooms.add(flush);
        report({ status: '发现本地草稿，等待授权…' });
      }
      connect();
    });
    return () => {
      disposed = true;
      if (!dirty() || blocked) finish();
      else flush();
    };
  }, [id, user, attempt]);
  return { ...state, retry: () => restart(n => n + 1),
    otherPending: pending.split(',').filter(key => key && key !== id) };
}
