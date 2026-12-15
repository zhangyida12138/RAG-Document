import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { deflateRaw, inflateRaw } from 'node:zlib';
import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { errors } from '../http/errors.ts';

const compress = promisify(deflateRaw);
const expand = promisify(inflateRaw);
const interval = 10;
const retained = 100;
const digest = (data: Buffer) => createHash('sha256').update(data).digest();

// 逆向补丁保存相同前后缀的字节数和被覆盖的旧字节。只在重建结束时解码 UTF-8。
export async function delta(previous: Buffer, next: Buffer) {
  const size = Math.min(previous.length, next.length);
  let left = 0, right = 0;
  while (left < size && previous[left] === next[left]) left++;
  while (right < size - left && previous[previous.length - 1 - right] === next[next.length - 1 - right]) right++;
  const old = previous.subarray(left, previous.length - right);
  const header = Buffer.alloc(41);
  header.writeUInt32BE(left, 0);
  header.writeUInt32BE(right, 4);
  digest(previous).copy(header, 8);
  header[40] = old.length > 512 ? 1 : 0;
  return Buffer.concat([header, header[40] ? await compress(old, { level: 1 }) : old]);
}

export async function revert(next: Buffer, patch: Buffer) {
  const left = patch.readUInt32BE(0), right = patch.readUInt32BE(4);
  const old = patch.subarray(41);
  const previous = Buffer.concat([next.subarray(0, left), patch[40] ? await expand(old) : old,
    next.subarray(next.length - right)]);
  if (!digest(previous).equals(patch.subarray(8, 40))) throw new Error('版本校验失败');
  return previous;
}

// 调用方已在同一事务中锁定 notes 行，序号不受重试、空更新及其他文档影响。
export async function saveVersion(db: PoolConnection, id: string, user: string, name: string,
  before: string, after: string, restoredFrom: number | null = null) {
  if (before === after) return;
  const [latest] = await db.execute<RowDataPacket[]>(
    'SELECT seq FROM note_versions WHERE note_id=? ORDER BY seq DESC LIMIT 1', [id]);
  const seq = Number(latest[0]?.seq ?? 0) + 1;
  const bytes = Buffer.from(after);
  const [patch, checkpoint] = await Promise.all([
    delta(Buffer.from(before), bytes),
    seq % interval === 0 ? compress(bytes, { level: 1 }) : null,
  ]);
  await db.execute(
    `INSERT INTO note_versions(note_id,seq,author_id,author_name,changed_at,restored_from,undo_delta,checkpoint)
     VALUES(?,?,?,?,UTC_TIMESTAMP(3),?,?,?)`, [id, seq, user, name, restoredFrom, patch, checkpoint]);
  if (seq > retained) await db.execute('DELETE FROM note_versions WHERE note_id=? AND seq=?', [id, seq - retained]);
}

export async function readVersion(db: PoolConnection, id: string, seq: number, current: string) {
  const anchor = Math.ceil(seq / interval) * interval;
  const [rows] = await db.execute<RowDataPacket[]>(
    `SELECT seq,undo_delta,checkpoint FROM note_versions WHERE note_id=? AND seq BETWEEN ? AND ? ORDER BY seq DESC`,
    [id, seq, anchor]);
  if (rows.at(-1)?.seq !== seq) throw errors.notFound('历史版本');
  let bytes: Buffer = rows[0]!.checkpoint ? await expand(rows[0]!.checkpoint) : Buffer.from(current);
  for (const row of rows) {
    const previous = await revert(bytes, row.undo_delta);
    if (row.seq === seq) return { before: previous.toString(), after: bytes.toString() };
    bytes = previous;
  }
  throw errors.notFound('历史版本');
}
