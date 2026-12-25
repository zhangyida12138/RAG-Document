import { saveVersion } from './store/versions.ts';
import { errors } from './http/errors.ts';
import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import { TextStyle, Color, FontFamily, FontSize } from '@tiptap/extension-text-style';
import CodeBlock from '@tiptap/extension-code-block';
import { TableKit } from '@tiptap/extension-table';
import { audienceJoins, canRead, role } from './store/visibility.ts';
import { logFailure } from './http/log.ts';
import type { Server } from 'node:http';
import { WebSocketServer, WebSocket } from 'ws';
import type { Pool, PoolConnection, RowDataPacket } from 'mysql2/promise';
import * as Y from 'yjs';
import { Extension, getSchema, Mark, Node } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { prosemirrorToYXmlFragment, prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from '@tiptap/y-tiptap';
import { validSequence, blockTypes, SESSION_COOKIE_NAME } from '@ragdoc/contracts';
import { pageIcons, referenceId, referenceUrl, referenceModes, type ReferenceMode } from '@ragdoc/contracts';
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
const layout = Extension.create({
  name: 'layout',
  addGlobalAttributes: () => [
    { types: ['tableRow'], attributes: { rowHeight: { default: null } } },
    { types: blockTypes, attributes: { blockId: { default: null }, indent: { default: 0 } } },
  ],
});
const columns = Node.create({ name: 'columns', group: 'block', content: 'column{2}', isolating: true });
const column = Node.create({ name: 'column', content: 'block+', isolating: true });
function identify(doc: Y.Doc) {
  const used = new Set<string>();
  const visit = (fragment: Y.XmlFragment) => {
    for (const item of fragment.toArray()) {
      if (!(item instanceof Y.XmlElement)) continue;
      if (blockTypes.includes(item.nodeName)) {
        let id = item.getAttribute('blockId');
        if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || used.has(id)) {
          id = crypto.randomUUID();
          item.setAttribute('blockId', id);
        }
        used.add(id);
      }
      visit(item);
    }
  };
  let repair: Uint8Array | undefined;
  const record = (update: Uint8Array) => {
    repair = update;
  };
  doc.on('update', record);
  doc.transact(() => visit(doc.getXmlFragment('default')));
  doc.off('update', record);
  return repair;
}
// 与前端 codeBlockMarks.ts 的 CODE_BLOCK_MARKS 保持一致：
// StarterKit 默认 codeBlock 的 marks 为空串，会让代码块内带 mark 的文档在 parsed.check() 抛 RangeError。
const CODE_BLOCK_MARKS = 'bold italic strike textStyle';

export const schema = getSchema([
  Mark.create({ name: 'plainUrl', inclusive: false, excludes: 'link' }),
  layout,
  TableKit,
  columns,
  column,
  inlineBoard,
  Node.create({
    name: 'pageReference', inline: true, group: 'inline', atom: true,
    addAttributes: () => ({
      targetId: { default: '', validate(value: unknown) {
        if (typeof value !== 'string' || (!referenceId.test(value) && !referenceUrl(value))) throw new RangeError('引用目标无效');
      } },
      mode: { default: 'title', validate(value: unknown) {
        if (!referenceModes.includes(value as ReferenceMode)) throw new RangeError('引用样式无效');
      } },
    }),
  }),
  Node.create({
    name: 'localMedia', inline: true, group: 'inline', atom: true,
    addAttributes: () => ({
      id: { default: '', validate(value: unknown) {
        if (typeof value !== 'string' || !referenceId.test(value)) throw new RangeError('媒体标识无效');
      } },
      kind: { default: 'image', validate(value: unknown) {
        if (value !== 'image' && value !== 'video' && value !== 'audio') throw new RangeError('媒体类型无效');
      } },
      name: { default: '', validate: 'string' },
    }),
  }),
  Node.create({
    name: 'image', inline: true, group: 'inline', atom: true,
    addAttributes: () => ({
      src: { default: '', validate(value: unknown) {
        if (typeof value !== 'string' || !/^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(value))
          throw new RangeError('内嵌图片无效');
      } },
      alt: { default: '', validate: 'string' },
    }),
  }),
  StarterKit.configure({ codeBlock: false }), CodeBlock.extend({ marks: CODE_BLOCK_MARKS }), TextStyle, Color, FontFamily, FontSize,
  TaskList,
  TaskItem.configure({ nested: true }),
]);
const rich = 'ragdoc:tiptap:1\n';
const board = 'ragdoc:canvas:1';
function initial(text: string) {
  if (text.startsWith(MARKDOWN_PREFIX)) text = text.slice(MARKDOWN_PREFIX.length);
  else if (text === board) return new Y.Doc();
  else if (text.startsWith(rich)) {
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
      (s.strokeWidth !== undefined && (!Number.isFinite(s.strokeWidth) || Number(s.strokeWidth) < 1 || Number(s.strokeWidth) > 12)) ||
      (s.opacity !== undefined && (!Number.isFinite(s.opacity) || Number(s.opacity) < 0.1 || Number(s.opacity) > 1)) ||
      !Number.isFinite(s.w) ||
      !Number.isFinite(s.h) ||
      typeof s.text !== 'string' ||
      s.text.length > 500 ||
      typeof s.color !== 'string' ||
      !/^#[a-f0-9]{6}$/i.test(s.color) ||
      ![
        '画笔',
        '矩形',
        '椭圆',
        '箭头',
        '便签',
        '文字',
        '流程',
        '判断',
        '主题',
        '实体',
        '连接',
        '图片',
        '时序图',
      ].includes(String(s.tool)) ||
      (s.tool === '时序图' && !validSequence(s.sequence)) ||
      (s.angle !== undefined && (!Number.isFinite(s.angle) || Math.abs(Number(s.angle)) > 360)) ||
      (s.tool === '连接' &&
        (typeof s.from !== 'string' ||
          typeof s.to !== 'string' ||
          s.from === s.to ||
          !['步骤', '分支', '关系'].includes(String(s.route)))) ||
      (s.tool === '图片' && !doc.getMap('images:' + key).has(id)) ||
      !Array.isArray(s.points) ||
      !s.points.every(validPoint)
    )
      throw new RangeError('画板数据不合法');
  }
}

function validateImages(doc: Y.Doc) {
  for (const key of doc.share.keys()) {
    if (!key.startsWith('images:')) continue;
    if (key !== 'images:shapes' && !/^images:board:[a-f0-9-]{36}$/i.test(key))
      throw new RangeError('图片位置无效');
    for (const [id, value] of doc.getMap<Uint8Array>(key)) {
      if (
        !(value instanceof Uint8Array) ||
        value.length > 300000 ||
        value.length < 24 ||
        !/^[a-f0-9-]{36}$/i.test(id)
      )
        throw new RangeError('图片无效');
      const bytes = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      let width = 0,
        height = 0;
      if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
        width = bytes.readUInt32BE(16);
        height = bytes.readUInt32BE(20);
      } else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') {
        switch (bytes.toString('ascii', 12, 16)) {
          case 'VP8X':
            width = 1 + bytes.readUIntLE(24, 3);
            height = 1 + bytes.readUIntLE(27, 3);
            break;
          case 'VP8 ':
            width = bytes.readUInt16LE(26) & 16383;
            height = bytes.readUInt16LE(28) & 16383;
            break;
          case 'VP8L':
            width = 1 + (bytes.readUInt16LE(21) & 16383);
            height = 1 + ((bytes.readUIntLE(22, 3) >> 6) & 16383);
            break;
        }
      }
      if (!width || !height || width > 1800 || height > 1800) throw new RangeError('图片尺寸无效');
    }
  }
}

type Peer = {
  avatarKey?: string | null;
  slot: number;
  userId: string;
  number: number;
  id: string;
  digest: string;
  role: string;
  name: string;
  socket: WebSocket;
};
type Access = RowDataPacket & { role: string; name: string };
async function access(db: Pool | PoolConnection, peer: Peer, root: string | undefined, lock = false) {
  const [rows] = await db.execute<Access[]>(
    `SELECT ${role} AS role,a.denied,n.content='ragdoc:canvas:1' AS board,v.id AS userId,
    v.display_name AS name, (SELECT avatar_key FROM user_avatars WHERE user_id=v.id) AS avatarKey FROM sessions s JOIN users v ON v.id=s.user_id
    LEFT JOIN user_access a ON a.user_id=v.id JOIN notes n ON n.id=? JOIN knowledge_nodes k ON k.note_id=n.id
    ${audienceJoins}
    WHERE s.token_digest=? AND s.revoked_at IS NULL AND s.expires_at>UTC_TIMESTAMP(3)
    AND v.status='active' AND n.archived_at IS NULL AND ${canRead} ${lock ? 'FOR UPDATE' : ''}`,
    [peer.id, peer.digest],
  );
  const row = rows[0];
  if (!row?.role) return;
  if (row.userId === root) row.denied = [];
  if (row.denied?.includes('read')) return;
  if (row.denied?.includes('edit') || (row.board && row.denied?.includes('board'))) row.role = 'reader';
  return row;
}
const base64 = (data: Uint8Array) => Buffer.from(data).toString('base64');

// 在当前 Y.Doc 上协调历史正文，保留客户端时钟及独立的内嵌画板、图片数据。
export function restoreBody(snapshot: Buffer, target: string, current: string, allowBoard: boolean) {
  const markdown = current.startsWith(MARKDOWN_PREFIX);
  if (current === board || target === board || target.startsWith(MARKDOWN_PREFIX) !== markdown)
    throw errors.validation('页面类型已变化', []);
  const doc = new Y.Doc();
  Y.applyUpdate(doc, snapshot);
  // 已经落盘的富文本直接按服务端模式解析，避免生成第二份临时 Y.Doc。
  const wanted = schema.nodeFromJSON(target.startsWith(rich)
    ? JSON.parse(target.slice(rich.length))
    : { type: 'doc', content: (markdown ? target.slice(MARKDOWN_PREFIX.length) : target)
        .split(/\r\n?|\n/).map(line => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] })) });
  wanted.check();
  if (!allowBoard) {
    const existing = new Set<string>();
    schema.nodeFromJSON(yDocToProsemirrorJSON(doc, 'default')).descendants(node => {
      if (node.type.name === 'inlineBoard') existing.add(node.attrs.id);
    });
    wanted.descendants(node => {
      if (node.type.name === 'inlineBoard' && !existing.has(node.attrs.id))
        throw errors.validation('没有恢复画板的权限', []);
    });
  }
  const updates: Uint8Array[] = [];
  doc.on('update', update => updates.push(update));
  prosemirrorToYXmlFragment(wanted, doc.getXmlFragment('default'));
  const json = yDocToProsemirrorJSON(doc, 'default');
  const restored = schema.nodeFromJSON(json);
  restored.check();
  if (!restored.eq(wanted)) throw errors.validation('历史正文校验失败', []);
  const repaired = identify(doc);
  const content = markdown ? MARKDOWN_PREFIX + restored.textBetween(0, restored.content.size, '\n')
    : rich + JSON.stringify(repaired ? yDocToProsemirrorJSON(doc, 'default') : json);
  if (!updates.length || content === current) throw errors.validation('当前正文已与所选版本一致', []);
  const bytes = Buffer.from(Y.encodeStateAsUpdate(doc));
  if (content.length > 1000000 || bytes.length > 2000000) throw errors.validation('恢复后文档超过大小限制', []);
  return { content, bytes, update: Y.mergeUpdates(updates) };
}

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
    const current = await access(pool, peer, config.adminUserId);
    if (!current?.role || current.role !== peer.role) {
      peer.socket.close(4003);
      return false;
    }
    if (peer.name !== current.name || peer.avatarKey !== current.avatarKey) {
      peer.name = current.name;
      peer.avatarKey = current.avatarKey;
      presence(peer.id);
    }
    return true;
  }
  function presence(id: string) {
    const room = [...peers].filter((p) => p.id === id);
    for (const p of room)
      send(p, {
        online: room.map((other) => ({
          number: other.number,
          name: other.name,
          avatarKey: other.avatarKey,
          slot: other.slot,
          self: p === other,
          sameAccount: other.userId === p.userId,
        })),
      });
  }

  // 锁住归属、会话与权限行后再合并。事务提交成功才向发送方确认。
  async function sync(peer: Peer, data?: Buffer) {
    let repair: Uint8Array | undefined;
    let iconChanged: boolean | undefined;
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      const auth = await access(db, peer, config.adminUserId, true);
      if (!auth?.role || (data && (auth.role === 'reader' || auth.role !== peer.role))) {
        await db.rollback();
        peer.socket.close(4003);
        return;
      }
      peer.role = auth.role;
      if (!data) {
        peer.name = auth.name;
        peer.avatarKey = auth.avatarKey;
      }
      peer.userId = auth.userId;
      const [rows] = await db.execute<RowDataPacket[]>(
        `SELECT n.content,s.snapshot FROM notes n
        LEFT JOIN note_states s ON s.note_id=n.id WHERE n.id=? FOR UPDATE`,
        [peer.id],
      );
      const row = rows[0]!;
      const doc = row.snapshot ? new Y.Doc() : initial(row.content);
      if (row.snapshot) Y.applyUpdate(doc, row.snapshot);
      const markdown = row.content.startsWith(MARKDOWN_PREFIX);
      if (!data && row.content !== board) {
        repair = identify(doc);
        if (repair && !markdown) {
          const projection = rich + JSON.stringify(yDocToProsemirrorJSON(doc, 'default'));
          await db.execute('UPDATE notes SET content=? WHERE id=?', [projection, peer.id]);
        }
      }
      if (data) {
        const restrictBoard = auth.denied?.includes('board');
        let boardChanged = false;
        if (restrictBoard)
          doc.once('afterTransaction', (tx) => {
            for (const [key, map] of doc.share) {
              if ((key.startsWith('board:') || key.startsWith('layers:') || key.startsWith('images:')) && tx.changed.has(map))
                boardChanged = true;
            }
          });
        const ids = new Set<string>();
        if (restrictBoard) {
          const old = schema.nodeFromJSON(yDocToProsemirrorJSON(doc, 'default'));
          old.descendants((n) => {
            if (n.type.name === 'inlineBoard') ids.add(n.attrs.id);
          });
        }
        const appearance = doc.getMap<number | string>('pageAppearance');
        const previousIcon = appearance.get('icon');
        Y.applyUpdate(doc, data);
        validateImages(doc);
        if (doc.share.has('pageAppearance')) {
          for (const [key,value] of doc.getMap<unknown>('pageAppearance')) {
            if (key === 'cover' && typeof value === 'string' && referenceId.test(value)) {
              const [images] = await db.execute<RowDataPacket[]>(
                "SELECT id FROM note_media WHERE id=? AND note_id=? AND mime LIKE 'image/%'", [value, peer.id]);
              if (images.length) continue;
            }
            if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= (key==='icon'?pageIcons.length:key==='cover'?4:0))
              throw new RangeError('文档封面或图标无效');
          }
        }
        const icon = appearance.get('icon');
        if (previousIcon !== icon) {
          iconChanged = true;
          if (icon === undefined) await db.execute('DELETE FROM note_icons WHERE note_id=?', [peer.id]);
          else await db.execute('INSERT INTO note_icons(note_id,icon) VALUES(?,?) ON DUPLICATE KEY UPDATE icon=?',
            [peer.id, icon, icon]);
        }
        for (const key of doc.share.keys()) {
          if (!key.startsWith('layers:')) continue;
          const layers = doc.getMap(key);
          const order = layers.get('order');
          if (layers.size && (layers.size !== 1 || !Array.isArray(order) ||
            order.some(id => typeof id !== 'string') || new Set(order).size !== order.length))
            throw new RangeError('画板层级数据不合法');
        }
        if (boardChanged) {
          await db.rollback();
          peer.socket.close(4003);
          return;
        }
        if (row.content !== board) {
          repair = identify(doc);
          const json = yDocToProsemirrorJSON(doc, 'default');
          const parsed = schema.nodeFromJSON(json);
          parsed.check();
          if (restrictBoard) {
            let added = false;
            parsed.descendants((n) => {
              if (n.type.name === 'inlineBoard' && !ids.has(n.attrs.id)) added = true;
            });

            if (added) {
              await db.rollback();
              peer.socket.close(4003);
              return;
            }
          }
          for (const key of doc.share.keys()) {
            if (key.startsWith('board:')) validateBoard(doc, key);
          }
          if (markdown) parsed.forEach(node => {
            if (node.type.name !== 'paragraph') throw new RangeError();
            node.forEach(child => { if (!child.isText || child.marks.length) throw new RangeError(); });
          });
          const projection = markdown
            ? MARKDOWN_PREFIX + parsed.textBetween(0, parsed.content.size, '\n')
            : rich + JSON.stringify(json);
          if (projection.length > 1000000) throw new RangeError();
          await saveVersion(db, peer.id, peer.userId, peer.name, row.content, projection);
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
      if (!row.snapshot || data || repair) {
        await db.execute(
          `INSERT INTO note_states(note_id,snapshot,revision) VALUES(?,?,1)
          ON DUPLICATE KEY UPDATE snapshot=?,revision=revision+1`,
          [peer.id, snapshot, snapshot],
        );
      }
      await db.commit();
      if (!data) {
        if (peer.socket.readyState !== WebSocket.OPEN) return;
        const room = [...peers].filter(p => p.id === peer.id);
        const same = room.find(p => p.userId === peer.userId);
        if (same) peer.slot = same.slot;
        else {
          const used = new Set(room.map(p => p.slot));
          while (used.has(peer.slot)) peer.slot++;
        }
        peers.add(peer);
        send(peer, { initial: base64(snapshot), userId: peer.userId, role: peer.role, board: row.content === board });
        presence(peer.id);
      }
    } catch (error) {
      await db.rollback();
      throw error;
    } finally {
      db.release();
    }
    if (repair && data) send(peer, { update: base64(repair) });
    if (data) {
      const outgoing = repair ? Y.mergeUpdates([data, repair]) : data;
      await Promise.all(
        [...peers]
          .filter((p) => p !== peer && p.id === peer.id)
          .map(async (p) => {
            if (await check(p)) send(p, { update: base64(outgoing), iconChanged });
          }),
      );
      send(peer, { ack: true, iconChanged });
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
        userId: '',
        slot: 0,
        number: ++nextPeer,
        id: match[1]!,
        digest: digestSessionToken(token, config.sessionSecret),
        socket: conn,
        role: '',
        name: '',
      };
      const fail = (err: unknown) => {
        logFailure(err, 'WS sync', err instanceof RangeError ? 400 : 500);
        conn.close(err instanceof RangeError ? 4009 : 1011);
      };
      conn.on('error', () => conn.terminate());
      conn.on('close', () => {
        peers.delete(peer);
        for (const p of peers) if (p.id === peer.id) send(p, { left: peer.number });
        presence(peer.id);
      });
      let busy = false;
      let waiting: Buffer | undefined;
      async function receive(data: Buffer) {
        if (busy) {
          if (waiting) conn.close(4008);
          else waiting = data;
          return;
        }
        busy = true;
        try {
          await sync(peer, data);
          while (waiting && conn.readyState === WebSocket.OPEN) {
            const next = waiting;
            waiting = undefined;
            await sync(peer, next);
          }
        } finally {
          busy = false;
        }
      }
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
            if (await check(p)) send(p, { cursor, number: peer.number, name: peer.name, slot: peer.slot });
          }),
        );
      }
      conn.on('message', (data, binary) => {
        if (!Buffer.isBuffer(data) || !peers.has(peer)) return conn.close(4008);
        if (!binary) {
          void relay(data).catch(fail);
          return;
        }
        void receive(data).catch(fail);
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
        .catch((error) => {
          logFailure(error, 'WS check', 500);
          p.socket.close(1011);
        });
  }, 4000);
  return {
    async broadcast(id: string, update?: Uint8Array) {
      const message = update ? { update: base64(update) } : { commentsChanged: true };
      await Promise.all([...peers].filter(p => p.id === id).map(async p => {
        try { if (await check(p)) send(p, message); }
        catch { p.socket.close(1011); }
      }));
    },
    close() {
      clearInterval(interval);
      for (const socket of ws.clients) socket.terminate();
      ws.close();
    },
  };
}
