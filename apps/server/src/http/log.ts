import { randomUUID } from 'node:crypto';
import { HttpError } from './errors.ts';

import { appendFile, rename, stat, mkdir } from 'node:fs/promises';
const dir = new URL('../../../../logs/', import.meta.url);
const file = new URL('server.log', dir);
let pending = Promise.resolve();
let queued = 0;
export function writeLog(event: object) {
  const line = JSON.stringify(event);
  console.error(line);
  if (queued >= 128) return;
  queued++;
  pending = pending
    .then(async () => {
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const info = await stat(file).catch(() => null);
      if (info && info.size >= 5 * 1024 * 1024) await rename(file, new URL('server.previous.log', dir));
      await appendFile(file, line + '\n', { mode: 0o600 });
    })
    .catch(() => console.warn('[server] 无法写入日志文件'))
    .finally(() => {
      queued--;
    });
}
// Log the route template and call sites only. Driver messages can contain bound values.
export function logFailure(error: unknown, route: string, status: number, actor?: string) {
  const requestId = randomUUID();
  const code =
    error instanceof HttpError
      ? error.code
      : error && typeof error === 'object' && 'code' in error
        ? String(error.code)
        : 'UNEXPECTED';
  const event = {
    time: new Date().toISOString(),
    requestId,
    route,
    status,
    actor,
    code: /^[A-Z0-9_]{1,64}$/.test(code) ? code : 'UNEXPECTED',
    frames:
      status >= 500 && error instanceof Error
        ? error.stack
            ?.split('\n')
            .filter((line) => /^\s+at /.test(line))
            .slice(0, 7)
        : undefined,
  };
  writeLog(event);
  return requestId;
}
