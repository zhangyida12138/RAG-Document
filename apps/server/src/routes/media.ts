import { randomUUID } from 'node:crypto';
import type { RowDataPacket } from 'mysql2/promise';
import { MEDIA_LIMIT, mediaTypes, referenceId } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { errors } from '../http/errors.ts';
import { readBytes, sendJson } from '../http/json.ts';
import { check, policy } from '../security/access.ts';
import { audienceJoins, canRead, role } from '../store/visibility.ts';
import { requireSession } from './auth.ts';

function validHeader(data: Buffer, mime: string) {
  const head = data.toString('latin1', 0, 16);
  switch (mime) {
    case 'image/jpeg': return head.startsWith('\xff\xd8\xff');
    case 'image/png': return head.startsWith('\x89PNG\r\n\x1a\n');
    case 'image/gif': return /^GIF8[79]a/.test(head);
    case 'image/webp': return head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP';
    case 'audio/wav': return head.startsWith('RIFF') && head.slice(8, 12) === 'WAVE';
    case 'audio/flac': return head.startsWith('fLaC');
    case 'audio/mpeg': return head.startsWith('ID3') || (data[0] === 255 && ((data[1] ?? 0) & 224) === 224);
    case 'audio/mp4': case 'video/mp4': return head.slice(4, 8) === 'ftyp';
    case 'audio/ogg': case 'video/ogg': return head.startsWith('OggS');
    case 'audio/webm': case 'video/webm': return head.startsWith('\x1a\x45\xdf\xa3');
    default: return false;
  }
}

export async function uploadMedia(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read', 'edit');
  const db = ctx.stores.mysql;
  const note = ctx.params.id ?? '';
  if (!db || !referenceId.test(note)) throw errors.notFound('文档');
  const mime = ctx.url.searchParams.get('type') ?? '';
  const kind = Object.entries(mediaTypes).find(([, types]) => types.includes(mime))?.[0];
  if (!kind) throw errors.validation('不支持此媒体格式', []);
  const data = await readBytes(ctx.req, MEDIA_LIMIT);
  if (!validHeader(data, mime)) throw errors.validation('文件格式与媒体类型不匹配', []);
  const id = randomUUID();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute<RowDataPacket[]>(
      `SELECT n.id FROM notes n JOIN knowledge_nodes k ON k.note_id=n.id JOIN users v ON v.id=?
       ${audienceJoins}
       WHERE n.id=? AND n.archived_at IS NULL AND k.archived_at IS NULL AND ${canRead}
       AND ${role} IN ('owner','editor') FOR UPDATE`, [user.id, note]);
    if (!rows.length) throw errors.notFound('文档');
    const [usage] = await conn.execute<RowDataPacket[]>(
      'SELECT SUM(byte_size) AS total FROM note_media WHERE note_id=?', [note]);
    if (Number(usage[0]?.total) + data.length > 250 * 1024 * 1024)
      throw errors.validation('当前文档的媒体已达到 250 MB 上限', []);
    await conn.execute('INSERT INTO note_media(id,note_id,mime,byte_size,data) VALUES(?,?,?,?,?)',
      [id, note, mime, data.length, data]);
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
  sendJson(ctx.res, 201, { id, kind });
}

export async function readMedia(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read');
  const db = ctx.stores.mysql;
  const id = ctx.params.id ?? '';
  if (!db || !referenceId.test(id)) throw errors.notFound('媒体');
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT f.mime,f.byte_size FROM note_media f JOIN notes n ON n.id=f.note_id
     JOIN knowledge_nodes k ON k.note_id=n.id JOIN users v ON v.id=? ${audienceJoins}
     WHERE f.id=? AND n.archived_at IS NULL AND k.archived_at IS NULL AND ${canRead}`, [user.id, id]);
  if (!rows[0]) throw errors.notFound('媒体');
  const size = Number(rows[0].byte_size);
  const range = /^bytes=(\d*)-(\d*)$/.exec(ctx.req.headers.range ?? '');
  const start = !range ? 0 : range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
  const end = range?.[2] && range[1] ? Math.min(size - 1, Number(range[2])) : size - 1;
  const res = ctx.res;
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; media-src 'self'; sandbox");
  if (start > end) {
    res.writeHead(416, { 'Content-Range': 'bytes */' + size });
    res.end();
    return;
  }
  const [parts] = await db.execute<RowDataPacket[]>(
    'SELECT SUBSTRING(data,?,?) AS bytes FROM note_media WHERE id=?', [start + 1, end - start + 1, id]);
  if (!parts[0]) throw errors.notFound('媒体');
  if (range) res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  res.writeHead(range ? 206 : 200, { 'Content-Type': rows[0].mime, 'Content-Length': end - start + 1 });
  res.end(parts[0].bytes);
}
