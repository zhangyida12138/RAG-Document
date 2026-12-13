/** 请求体读取（带大小上限）与 JSON 响应写出。 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, errors } from './errors.ts';

export type ResponseHeaders = Record<string, string | string[]>;

/** 请求体 JSON 上限 32 KiB（docs/auth-design.md §3）。 */
export const BODY_LIMIT_BYTES = 32 * 1024;

/**
 * 读取并解析 JSON 请求体：
 * - 超过 limitBytes → 413 PAYLOAD_TOO_LARGE
 * - 非法 JSON → 400 VALIDATION_ERROR（details 指向 body）
 * - 空请求体 → undefined（交给契约校验产出 VALIDATION_ERROR）
 */
export async function readJsonBody(
  req: IncomingMessage,
  limitBytes: number = BODY_LIMIT_BYTES,
): Promise<unknown> {
  const bytes = await readBytes(req, limitBytes);
  if (!bytes.length) return undefined;
  const text = bytes.toString('utf8');
  if (text.trim().length === 0) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new HttpError(400, 'VALIDATION_ERROR', '请求体不是合法 JSON', [
      { field: 'body', message: '请求体不是合法 JSON' },
    ]);
  }
}

/** 204 No Content：用于删除这类没有响应体的成功响应。 */
export function sendNoContent(res: ServerResponse): void {
  res.writeHead(204);
  res.end();
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: ResponseHeaders = {},
): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(payload)),
    'cache-control': 'no-store',
    ...headers,
  });
  res.end(payload);
}

export function sendError(res: ServerResponse, error: HttpError): void {
  const headers: ResponseHeaders = { ...error.headers };
  const message =
    error.status >= 500
      ? '服务暂时不可用，请稍后重试'
      : error.status === 404
        ? '内容不存在或无权访问'
        : error.status === 413
          ? '提交内容过大，请缩小后重试'
          : error.status === 403 && error.code !== 'ACCOUNT_DISABLED'
            ? '当前操作未获授权'
            : error.code === 'NOTE_TREE_INVALID'
              ? '目录层级或位置无效'
              : error.message;
  sendJson(
    res,
    error.status,
    {
      error: {
        code: error.code,
        message,
        requestId: error.code === 'INVALID_CREDENTIALS' ? undefined : res.getHeader('x-request-id'),
        ...(error.status >= 500 || error.details === undefined ? {} : { details: error.details }),
      },
    },
    headers,
  );
}

export async function readBytes(req: IncomingMessage, limitBytes: number): Promise<Buffer> {
  const declaredLength = req.headers['content-length'];
  if (typeof declaredLength === 'string') {
    const declared = Number.parseInt(declaredLength, 10);
    if (Number.isFinite(declared) && declared > limitBytes) {
      req.resume();
      throw errors.payloadTooLarge(limitBytes);
    }
  }

  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : (chunk as Buffer);
    total += buffer.byteLength;
    if (total > limitBytes) {
      throw errors.payloadTooLarge(limitBytes);
    }
    chunks.push(buffer);
  }

  return Buffer.concat(chunks);
}
