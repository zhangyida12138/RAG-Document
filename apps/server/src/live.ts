import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import * as Y from 'yjs';
import { getSchema, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from '@tiptap/y-tiptap';
import { SESSION_COOKIE_NAME } from '@ragdoc/contracts';
import { digestSessionToken } from './security/session-token.ts';
import { parseCookieHeader } from './http/cookies.ts';
import type { AppConfig } from './config.ts';

const inlineBoard = Node.create({
  name: 'inlineBoard',
  group: 'block',
  atom: true,
  addAttributes: () => ({
    id: {
      default: null,
      validate(value: unknown) {
        if (typeof value !== 'string' || !/^[0-9a-f-]{36}$/i.test(value))
          throw new RangeError('画板编号不合法');
      },
    },
  }),
});
const schema = getSchema([inlineBoard, StarterKit, TaskList, TaskItem.configure({ nested: true })]);
const rich = 'ragdoc:tiptap:1\n';
const board = 'ragdoc:canvas:1';
function initial(text: string) {
  if (text === board) return new Y.Doc();
  if (text.startsWith(rich)) {
    try {
      const doc = schema.nodeFromJSON(JSON.parse(text.slice(rich.length)));
      doc.check();
      if (doc.type === schema.topNodeType) return prosemirrorJSONToYDoc(schema, doc.toJSON(), 'default');
    } catch {
      /* 旧版原文 */
    }
  }
  return prosemirrorJSONToYDoc(
    schema,
    {
      type: 'doc',
      content: text
        .split(/\r\n?|\n/)
        .map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })),
    },
    'default',
  );
}

// 画板客户端可共享的仅为受限的图形数据。损坏数据不入库、不广播。
function validateBoard(doc: Y.Doc, key = 'shapes') {
  const shapes = doc.getMap<Record<string, unknown>>(key);
  const validPoint = (v: unknown) =>
    !!v && typeof v === 'object' && 'x' in v && 'y' in v && Number.isFinite(v.x) && Number.isFinite(v.y);
  for (const [id, s] of shapes) {
    if (
      !s ||
      typeof s !== 'object' ||
      s.id !== id ||
      !validPoint(s) ||
      !Number.isFinite(s.w) ||
      !Number.isFinite(s.h) ||
      typeof s.text !== 'string' ||
      s.text.length > 500 ||
      typeof s.color !== 'string' ||
      !/^#[a-f0-9]{6}$/i.test(s.color) ||
      !['画笔', '矩形', '椭圆', '箭头', '便签', '文字'].includes(String(s.tool)) ||
      !Array.isArray(s.points) ||
      !s.points.every(validPoint)
    )
      throw new RangeError('画板数据不合法');
  }
}

type Peer = { number: number; id: string; digest: string; role: string; name: string; socket: WebSocket };
type Access = RowDataPacket & { role: string; name: string };
async function access(db: Pool | PoolConnection, peer: Peer, lock = false) {
  const [rows] = await db.execute<Access[]>(
    `SELECT IF(n.owner_id=u.id,'owner',COALESCE(sm.access_role,m.access_role)) AS role,
    u.display_name AS name FROM sessions s JOIN users u ON u.id=s.user_id
    JOIN notes n ON n.id=? LEFT JOIN note_shares m ON m.note_id=n.id AND m.user_id=u.id
    LEFT JOIN space_notes sn ON sn.note_id=n.id
    LEFT JOIN space_members sm ON sm.space_id=sn.space_id AND sm.user_id=u.id
    WHERE s.token_digest=? AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(3)
    AND u.status='active' AND n.archived_at IS NULL ${lock ? 'FOR UPDATE' : ''}`,
    [peer.id, peer.digest],
  );
  return rows[0];
}
const base64 = (data: Uint8Array) => Buffer.from(data).toString('base64');

export function attachLive(server: Server, pool: Pool, config: AppConfig) {
  const ws = new WebSocketServer({ noServer: true, maxPayload: 3 * 1024 * 1024 });
  let nextPeer = 0;
  const peers = new Set<Peer>();
  const send = (peer: Peer, message: object) => {
    if (peer.socket.bufferedAmount > 4 * 1024 * 1024) {
      peer.socket.terminate();
      return;
    }
    if (peer.socket.readyState === WebSocket.OPEN) peer.socket.send(JSON.stringify(message));
  };
  async function check(peer: Peer) {
    const current = await access(pool, peer);
    if (!current?.role || current.role !== peer.role) {
      peer.socket.close(4003);
      return false;
    }
    return true;
  }
  function presence(id: string) {
    const room = [...peers].filter((p) => p.id === id);
    for (const p of room) send(p, { online: room.map((other) => other.name) });
  }

  // 锁住归属、会话与权限行后再合并。事务提交成功才向发送方确认。
  async function sync(peer: Peer, data?: Buffer) {
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      const auth = await access(db, peer, true);
      if (!auth?.role || (data && (auth.role === 'reader' || auth.role !== peer.role))) {
        await db.rollback();
        peer.socket.close(4003);
        return;
      }
      peer.role = auth.role;
      peer.name = auth.name;
      const [rows] = await db.execute<RowDataPacket[]>(
        `SELECT n.content,s.snapshot FROM notes n
        LEFT JOIN note_states s ON s.note_id=n.id WHERE n.id=? FOR UPDATE`,
        [peer.id],
      );
      const row = rows[0]!;
      const doc = row.snapshot ? new Y.Doc() : initial(row.content);
      if (row.snapshot) Y.applyUpdate(doc, row.snapshot);
      if (data) {
        Y.applyUpdate(doc, data);
        if (row.content !== board) {
          const json = yDocToProsemirrorJSON(doc, 'default');
          schema.nodeFromJSON(json).check();
          for (const key of doc.share.keys()) {
            if (key.startsWith('board:')) validateBoard(doc, key);
          }
          const projection = rich + JSON.stringify(json);
          if (projection.length > 1000000) throw new RangeError();
          await db.execute('UPDATE notes SET content=?, updated_at=UTC_TIMESTAMP(3) WHERE id=?', [
            projection,
            peer.id,
          ]);
        } else {
          validateBoard(doc);
          await db.execute('UPDATE notes SET updated_at=UTC_TIMESTAMP(3) WHERE id=?', [peer.id]);
        }
      }
      const snapshot = Buffer.from(Y.encodeStateAsUpdate(doc));
      if (snapshot.length > 2000000) throw new RangeError();
      if (!row.snapshot || data) {
        await db.execute(
          `INSERT INTO note_states(note_id,snapshot,revision) VALUES(?,?,1)
          ON DUPLICATE KEY UPDATE snapshot=?,revision=revision+1`,
          [peer.id, snapshot, snapshot],
        );
      }
      await db.commit();
      if (!data) {
        if (peer.socket.readyState !== WebSocket.OPEN) return;
        peers.add(peer);
        send(peer, { initial: base64(snapshot), role: peer.role, board: row.content === board });
        presence(peer.id);
      }
    } catch (error) {
      await db.rollback();
      throw error;
    } finally {
      db.release();
    }
    if (data) {
      await Promise.all(
        [...peers]
          .filter((p) => p !== peer && p.id === peer.id)
          .map(async (p) => {
            if (await check(p)) send(p, { update: base64(data) });
          }),
      );
      send(peer, { ack: true });
    }
  }
  server.on('upgrade', (req, socket, head) => {
    const match = /^\/api\/live\/([a-f0-9-]{36})$/.exec(req.url ?? '');
    const token = parseCookieHeader(req.headers.cookie)[SESSION_COOKIE_NAME];
    if (
      !match ||
      !token ||
      !config.allowedOrigins.includes(req.headers.origin ?? '') ||
      ws.clients.size >= 80
    ) {
      socket.destroy();
      return;
    }
    ws.handleUpgrade(req, socket, head, (conn) => {
      const peer: Peer = {
        number: ++nextPeer,
        id: match[1]!,
        digest: digestSessionToken(token, config.sessionSecret),
        socket: conn,
        role: '',
        name: '',
      };
      const fail = (err: unknown) => {
        console.warn('[live]', err instanceof Error ? err.message : 'sync error');
        conn.close(err instanceof RangeError ? 4009 : 1011);
      };
      conn.on('error', () => conn.terminate());
      conn.on('close', () => {
        peers.delete(peer);
        for (const p of peers) if (p.id === peer.id) send(p, { left: peer.number });
        presence(peer.id);
      });
      let busy = false;
      let lastCursor = 0;
      async function relay(raw: Buffer) {
        if (raw.length > 2048 || Date.now() - lastCursor < 40) return;
        lastCursor = Date.now();
        let cursor;
        try {
          const value = JSON.parse(raw.toString()).cursor;
          if (value !== null && (!value?.anchor || !value?.head)) return;
          cursor =
            value === null
              ? null
              : {
                  anchor: Y.relativePositionToJSON(Y.createRelativePositionFromJSON(value.anchor)),
                  head: Y.relativePositionToJSON(Y.createRelativePositionFromJSON(value.head)),
                };
        } catch {
          return;
        }
        const others = [...peers].filter((p) => p.id === peer.id && p !== peer);
        if (!others.length || !(await check(peer))) return;
        await Promise.all(
          others.map(async (p) => {
            if (await check(p)) send(p, { cursor, number: peer.number, name: peer.name });
          }),
        );
      }
      conn.on('message', (data, binary) => {
        if (!Buffer.isBuffer(data) || !peers.has(peer)) return conn.close(4008);
        if (!binary) {
          void relay(data).catch(fail);
          return;
        }
        if (busy) return conn.close(4008);
        busy = true;
        void sync(peer, data)
          .catch(fail)
          .finally(() => {
            busy = false;
          });
      });
      void sync(peer).catch(fail);
    });
  });
  const interval = setInterval(() => {
    for (const p of peers)
      void check(p)
        .then((valid) => {
          if (valid) send(p, { ping: true });
        })
        .catch(() => p.socket.close(1011));
  }, 4000);
  return () => {
    clearInterval(interval);
    for (const socket of ws.clients) socket.terminate();
    ws.close();
  };
}
