/**
 * 统一的 HTTP 错误类型：status + 契约错误码 + 可选 details / 响应头。
 * 错误码一律取自 @ragdoc/contracts，避免服务端私自造码。
 */

import { ERROR_CODES } from '@ragdoc/contracts';
import type { ErrorCode, FieldError } from '@ragdoc/contracts';

export type HttpErrorHeaders = Record<string, string>;

export class HttpError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details: FieldError[] | undefined;
  readonly headers: HttpErrorHeaders | undefined;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    details?: FieldError[],
    headers?: HttpErrorHeaders,
  ) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.headers = headers;
  }
}

export const errors = {
  validation(message: string, details: FieldError[]): HttpError {
    return new HttpError(400, ERROR_CODES.validationFailed, message, details);
  },
  invalidCredentials(): HttpError {
    return new HttpError(401, ERROR_CODES.invalidCredentials, '邮箱或密码不正确');
  },
  unauthenticated(message = '请先登录'): HttpError {
    return new HttpError(401, ERROR_CODES.unauthenticated, message);
  },
  accountDisabled(): HttpError {
    return new HttpError(403, ERROR_CODES.accountDisabled, '账号已被停用，请联系管理员');
  },
  csrfInvalid(): HttpError {
    return new HttpError(403, ERROR_CODES.csrfInvalid, 'CSRF 校验失败');
  },
  originNotAllowed(origin: string): HttpError {
    return new HttpError(403, ERROR_CODES.originNotAllowed, `来源 ${origin} 不在允许列表内`);
  },
  payloadTooLarge(limitBytes: number): HttpError {
    return new HttpError(413, ERROR_CODES.payloadTooLarge, `请求体超过 ${limitBytes} 字节上限`);
  },
  rateLimited(retryAfterSeconds: number): HttpError {
    return new HttpError(429, ERROR_CODES.rateLimited, '请求过于频繁，请稍后再试', undefined, {
      'retry-after': String(retryAfterSeconds),
    });
  },
  notFound(pathname: string): HttpError {
    return new HttpError(404, ERROR_CODES.notFound, `路径 ${pathname} 不存在`);
  },
  methodNotAllowed(allowedMethods: readonly string[]): HttpError {
    return new HttpError(405, ERROR_CODES.methodNotAllowed, '请求方法不被允许', undefined, {
      allow: allowedMethods.join(', '),
    });
  },
  internal(): HttpError {
    return new HttpError(500, ERROR_CODES.internal, '服务器内部错误');
  },
};
