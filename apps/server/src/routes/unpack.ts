import { crc32, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { fromBufferPromise, openPromise, type ZipFile, type Entry as ZipEntry } from 'yauzl';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { extract } from 'tar-stream';
import type { RequestContext } from '../http/context.ts';
import { errors, HttpError } from '../http/errors.ts';
import { readBytes, sendJson } from '../http/json.ts';
import { requireSession } from './auth.ts';
import { check, policy } from '../security/access.ts';

const mb = 1024 * 1024;
const max = 32 * mb;
type Entry = { name: string; error?: string; data?: string };
function reason(path: string, size: number) {
  if (path.length > 512 || /^(\/|[a-z]:)|[\x00-\x1f\ufffd]/i.test(path) || path.split('/').includes('..'))
    return '文件路径无效';
  if (!/\.(md|markdown|txt|csv|tsv|html?|docx|png|jpe?g|webp)$/i.test(path)) return '不支持此文件格式';
  if (size > (/\.(png|jpe?g|webp)$/i.test(path) ? 12 : /\.docx$/i.test(path) ? 10 : 1) * mb) return '文件超过单篇大小限制';
  if (!size) return '文件为空';
  return '';
}
export async function unpack(bytes: Buffer | ZipFile, kind: string, emit?: (file: Entry) => Promise<void>) {
  const adminZip = !Buffer.isBuffer(bytes);
  const files: Entry[] = [];
  let total = 0,
    entries = 0;
  function count() {
    if (++entries > 500 || files.length > 200) throw errors.validation('每包最多 200 个文件、500 个条目', []);
  }
  function entry(raw: string, size: number, regular: boolean) {
    const path = raw.replaceAll('\\', '/');
    if (/(^|\/)(__MACOSX\/|\.DS_Store$|\._[^/]+$)/.test(path)) return;
    if (files.length >= 200) throw errors.validation('每包最多 200 个文件', []);
    const file: Entry = { name: path.slice(0, 512) };
    files.push(file);
    const error = regular ? reason(path, size) : '不支持链接或特殊文件';
    if (error) {
      file.error = error;
      return;
    }
    total += size;
    if (!adminZip && total > max) throw errors.validation('解包总量超过 32 MiB，请拆分压缩包', []);
    return file;
  }
  if (kind === 'zip') {
    const zip = adminZip ? bytes : await fromBufferPromise(bytes, { decodeStrings: false });
    // Validate the complete directory before starting a streaming response.
    const sources = new Map<Entry, ZipEntry>();
    try {
      for await (const item of zip.eachEntry()) {
        count();
        const name = item.fileNameRaw.toString('utf8');
        if (name.endsWith('/')) continue;
        const type = (item.externalFileAttributes >>> 16) & 0xf000;
        const file = entry(name, item.uncompressedSize, !type || type === 0x8000);
        if (!file) continue;
        if (item.isEncrypted()) {
          file.error = '不支持加密文件';
          continue;
        }
        sources.set(file, item);
      }
      for (const file of files) {
        const item = sources.get(file);
        if (item) {
          try {
            const stream = await zip.openReadStreamPromise(item);
            const chunks: Buffer[] = [];
            let length = 0;
            for await (const chunk of stream) {
              length += chunk.length;
              if (length > item.uncompressedSize) throw Error();
              chunks.push(chunk);
            }
            const data = Buffer.concat(chunks);
            if (length !== item.uncompressedSize || crc32(data) !== item.crc32) throw Error();
            file.data = data.toString('base64');
          } catch {
            file.error = '文件损坏或压缩方式不支持';
          }
        }
        if (emit) {
          await emit(file);
          delete file.data;
        }
      }
    } finally {
      zip.close();
    }
  } else {
    if (adminZip) throw Error('需要 ZIP 文件');
    const tar = kind === 'tar' ? bytes : await promisify(gunzip)(bytes, { maxOutputLength: max });
    await new Promise<void>((resolve, reject) => {
      const archive = extract();
      archive.on('entry', (header, stream, next) => {
        try {
          count();
          const file =
            header.type === 'directory'
              ? undefined
              : entry(header.name, header.size ?? 0, header.type === 'file');
          const chunks: Buffer[] = [];
          stream.on('error', reject);
          stream.on('data', (chunk: Buffer) => {
            if (file) chunks.push(chunk);
          });
          stream.on('end', () => {
            if (file) file.data = Buffer.concat(chunks).toString('base64');
            next();
          });
        } catch (e) {
          archive.destroy();
          reject(e);
        }
      });
      archive.on('finish', resolve);
      archive.on('error', reject);
      archive.end(tar);
    });
  }
  if (!files.length) throw errors.validation('压缩包内没有文件', []);
  return files;
}

// Spool only the compressed input. Never use entry names as filesystem paths.
async function adminArchive(ctx: RequestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'ragdoc-zip-'));
  try {
    const path = join(dir, 'upload.zip');
    await pipeline(ctx.req, createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    const zip = await openPromise(path, { decodeStrings: false, autoClose: false });
    const { res } = ctx;
    const streaming = ctx.url.searchParams.get('stream') === '1';
    let first = true;
    await unpack(zip, 'zip', async (file) => {
      if (res.destroyed) throw Error('连接已关闭');
      if (first) res.writeHead(200, {
        'content-type': streaming ? 'application/x-ndjson' : 'application/json',
        'cache-control': 'no-store',
      });
      const prefix = streaming ? '' : first ? '{"files":[' : ',';
      first = false;
      await new Promise<void>((resolve, reject) => {
        res.write(prefix + JSON.stringify(file) + '\n', err => err ? reject(err) : resolve());
      });
    });
    res.end(streaming ? '{"done":true}\n' : ']}');
  } catch (err) {
    if (!ctx.res.headersSent) throw err;
    if (!ctx.res.destroyed) ctx.res.end(JSON.stringify({ failure: err instanceof HttpError ? err.message : '压缩包读取失败' }) + '\n');
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
export async function unpackArchive(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  const access = await policy(ctx, user.id);
  check(access, 'read', 'create', 'import');
  const kind = ctx.url.searchParams.get('format');
  if (!kind || !['zip', 'tar', 'tar.gz'].includes(kind)) throw errors.validation('不支持的压缩格式', []);
  try {
    if (kind === 'zip' && access.admin) return await adminArchive(ctx);
    const input = await readBytes(ctx.req, 20 * mb);
    sendJson(ctx.res, 200, { files: await unpack(input, kind) });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (kind === 'zip' && access.admin) throw errors.validation('ZIP 读取失败，请检查压缩包完整性及服务器临时磁盘空间', []);
    throw errors.validation('压缩包损坏、格式不匹配或解包超过 32 MiB', []);
  }
}
