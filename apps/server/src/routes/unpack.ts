import { crc32, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { fromBufferPromise } from 'yauzl';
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
export async function unpack(bytes: Buffer, kind: string) {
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
    if (total > max) throw errors.validation('解包总量超过 32 MiB，请拆分压缩包', []);
    return file;
  }
  if (kind === 'zip') {
    const zip = await fromBufferPromise(bytes, { decodeStrings: false });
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
    } finally {
      zip.close();
    }
  } else {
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
export async function unpackArchive(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read', 'create', 'import');
  const kind = ctx.url.searchParams.get('format');
  if (!kind || !['zip', 'tar', 'tar.gz'].includes(kind)) throw errors.validation('不支持的压缩格式', []);
  const input = await readBytes(ctx.req, 20 * mb);
  try {
    sendJson(ctx.res, 200, { files: await unpack(input, kind) });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw errors.validation('压缩包损坏、格式不匹配或解包超过 32 MiB', []);
  }
}
