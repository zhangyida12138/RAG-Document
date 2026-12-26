import { CSRF_COOKIE_NAME, CSRF_HEADER_NAME } from '@ragdoc/contracts';
import type { ApiErrorBody, CsrfResponse, ErrorCode, FieldError } from '@ragdoc/contracts';

/** 后端没响应（断网、后端未启动、代理未起）时使用的本地错误码，不来自契约。 */
export const NETWORK_ERROR_CODE = 'NETWORK_ERROR' as const;

export type ApiErrorCode = ErrorCode | typeof NETWORK_ERROR_CODE;

export type ApiErrorInit = {
  code: ApiErrorCode;
  message: string;
  status: number;
  details?: readonly FieldError[];
  retryAfterSeconds?: number | null;
};

/** 把 "HTTP 失败 + 契约错误体" 归一成一个可判定的错误对象，页面只按 code 分支。 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details: readonly FieldError[];
  readonly retryAfterSeconds: number | null;

  constructor(init: ApiErrorInit) {
    super(init.message);
    this.name = 'ApiError';
    this.code = init.code;
    this.status = init.status;
    this.details = init.details ?? [];
    this.retryAfterSeconds = init.retryAfterSeconds ?? null;
  }
}

function readCookie(name: string): string | null {
  const prefix = `${name}=`;
  for (const chunk of document.cookie.split(';')) {
    const item = chunk.trim();
    if (item.startsWith(prefix)) {
      const value = item.slice(prefix.length);
      return value.length > 0 ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function isApiErrorBody(value: unknown): value is ApiErrorBody {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as { error?: unknown };
  if (typeof candidate.error !== 'object' || candidate.error === null) return false;
  const inner = candidate.error as { code?: unknown };
  return typeof inner.code === 'string';
}

function parseRetryAfter(response: Response): number | null {
  const header = response.headers.get('retry-after');
  if (header === null) return null;
  const seconds = Number.parseInt(header, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

function toApiError(response: Response, payload: unknown): ApiError {
  const retryAfterSeconds = parseRetryAfter(response);
  if (isApiErrorBody(payload)) {
    return new ApiError({
      code: payload.error.code,
      message:
        response.status >= 500
          ? '服务暂时不可用，请稍后重试' +
            (payload.error.requestId ? '（编号 ' + payload.error.requestId + '）' : '')
          : payload.error.message,
      status: response.status,
      details: response.status >= 500 ? [] : (payload.error.details ?? []),
      retryAfterSeconds,
    });
  }
  return new ApiError({
    code: 'INTERNAL_ERROR',
    message: '操作暂时无法完成，请稍后重试',
    status: response.status,
    retryAfterSeconds,
  });
}

export type RequestOptions = {
  signal?: AbortSignal;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  headers?: Record<string, string>;
};

type Decoder<T> = (response: Response) => Promise<T>;
export async function requestJson<T>(path: string, options: RequestOptions = {}, decode?: Decoder<T>): Promise<T> {
  const { method = 'GET', body, headers } = options;
  const init: RequestInit = {
    method,
    signal: options.signal,
    // 会话走 HttpOnly Cookie，必须带上凭据
    credentials: 'include',
    headers: {
      accept: 'application/json',
      ...(body === undefined
        ? {}
        : { 'content-type': body instanceof Blob ? 'application/octet-stream' : 'application/json' }),
      ...headers,
    },
  };
  if (body !== undefined) {
    init.body = body instanceof Blob ? body : JSON.stringify(body);
  }

  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    options.signal?.throwIfAborted();
    throw new ApiError({
      code: NETWORK_ERROR_CODE,
      message: '无法连接服务端',
      status: 0,
    });
  }

  if (response.ok && decode) return decode(response);
  const text = await response.text();
  const payload: unknown = text.length > 0 ? parseJson(text) : null;

  if (!response.ok) {
    throw toApiError(response, payload);
  }
  return payload as T;
}

let pendingCsrf: Promise<CsrfResponse> | undefined;
/** Concurrent requests must agree on one token. Only share an in-flight issuance, never a cached token. */
async function resolveCsrfToken(forceRefresh: boolean): Promise<string> {
  if (pendingCsrf) return (await pendingCsrf).csrfToken;
  if (!forceRefresh) {
    const existing = readCookie(CSRF_COOKIE_NAME);
    if (existing !== null) return existing;
  }
  pendingCsrf = requestJson<CsrfResponse>('/api/auth/csrf').finally(() => { pendingCsrf = undefined; });
  return (await pendingCsrf).csrfToken;
}

/** 需要 CSRF 头的状态变更方法。GET 不在此列，读请求不校验令牌。 */
export type MutatingMethod = 'POST' | 'PATCH' | 'DELETE';

async function mutateWithCsrf<T>(
  method: MutatingMethod,
  path: string,
  body: unknown,
  forceRefresh: boolean,
  decode?: Decoder<T>,
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const token = await resolveCsrfToken(forceRefresh);
  signal?.throwIfAborted();
  return requestJson<T>(path, {
    signal,
    method,
    body,
    headers: { [CSRF_HEADER_NAME]: token },
  }, decode);
}

/**
 * 状态变更请求统一入口：令牌可能因过期或换设备失效，命中 CSRF_INVALID 时
 * 重新申领令牌并重试一次（只重试一次，避免签名错误变成死循环）。
 */
async function mutateJson<T>(method: MutatingMethod, path: string, body: unknown, decode?: Decoder<T>, signal?: AbortSignal): Promise<T> {
  try {
    return await mutateWithCsrf<T>(method, path, body, false, decode, signal);
  } catch (error) {
    if (error instanceof ApiError && error.code === 'CSRF_INVALID') {
      return await mutateWithCsrf<T>(method, path, body, true, decode, signal);
    }
    throw error;
  }
}

export async function postJson<T>(path: string, body: unknown, decode?: Decoder<T>, signal?: AbortSignal): Promise<T> {
  return mutateJson<T>('POST', path, body, decode, signal);
}

/** PATCH 同样走双提交 CSRF，文档保存复用这条路径，不另起一套请求逻辑。 */
export async function patchJson<T>(path: string, body: unknown): Promise<T> {
  return mutateJson<T>('PATCH', path, body);
}
