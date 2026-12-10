/**
 * 两端共享的数据契约与校验。
 *
 * 该模块会被 apps/server 用 Node 原生类型擦除直接运行，因此只允许「可擦除语法」：
 * 不使用 enum、namespace、参数属性（tsconfig 已开启 erasableSyntaxOnly 强制约束）。
 */

export const EMAIL_MAX_LENGTH = 254;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 200;
export const DISPLAY_NAME_MAX_LENGTH = 40;

export const SESSION_COOKIE_NAME = 'rag_sid';
export const CSRF_COOKIE_NAME = 'rag_csrf';
export const CSRF_HEADER_NAME = 'x-csrf-token';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const ERROR_CODES = {
  validationFailed: 'VALIDATION_ERROR',
  emailTaken: 'EMAIL_TAKEN',
  invalidCredentials: 'INVALID_CREDENTIALS',
  unauthenticated: 'UNAUTHENTICATED',
  accountDisabled: 'ACCOUNT_DISABLED',
  originNotAllowed: 'ORIGIN_NOT_ALLOWED',
  csrfInvalid: 'CSRF_INVALID',
  rateLimited: 'RATE_LIMITED',
  payloadTooLarge: 'PAYLOAD_TOO_LARGE',
  notFound: 'NOT_FOUND',
  methodNotAllowed: 'METHOD_NOT_ALLOWED',
  internal: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export type FieldError = {
  field: string;
  message: string;
};

/** 对外暴露的用户视图，绝不包含 password_hash。 */
export type PublicUser = {
  id: string;
  email: string;
  displayName: string;
  createdAt: string;
};

export type RegisterRequest = {
  email: string;
  password: string;
  displayName?: string;
};

export type LoginRequest = {
  email: string;
  password: string;
};

export type AuthResponse = {
  user: PublicUser;
};

export type CsrfResponse = {
  csrfToken: string;
};

export type ApiErrorBody = {
  error: {
    code: ErrorCode;
    message: string;
    details?: FieldError[];
  };
};

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; errors: FieldError[] };

/** 邮箱统一按「去首尾空白 + 小写」存储与比较。 */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function readObject(payload: unknown): Record<string, unknown> | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return undefined;
  }
  return payload as Record<string, unknown>;
}

function readString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key];
  return typeof value === 'string' ? value : undefined;
}

function checkEmail(raw: string | undefined, errors: FieldError[]): string | undefined {
  const email = normalizeEmail(raw ?? '');
  if (email.length === 0) {
    errors.push({ field: 'email', message: '邮箱不能为空' });
    return undefined;
  }
  if (email.length > EMAIL_MAX_LENGTH) {
    errors.push({ field: 'email', message: `邮箱最长 ${EMAIL_MAX_LENGTH} 个字符` });
    return undefined;
  }
  if (!EMAIL_PATTERN.test(email)) {
    errors.push({ field: 'email', message: '邮箱格式不正确' });
    return undefined;
  }
  return email;
}

function checkPassword(raw: string | undefined, errors: FieldError[]): string | undefined {
  if (raw === undefined || raw.length === 0) {
    errors.push({ field: 'password', message: '密码不能为空' });
    return undefined;
  }
  if (raw.length < PASSWORD_MIN_LENGTH) {
    errors.push({ field: 'password', message: `密码至少 ${PASSWORD_MIN_LENGTH} 位` });
    return undefined;
  }
  if (raw.length > PASSWORD_MAX_LENGTH) {
    errors.push({ field: 'password', message: `密码最长 ${PASSWORD_MAX_LENGTH} 位` });
    return undefined;
  }
  return raw;
}

function checkDisplayName(raw: string | undefined, errors: FieldError[]): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  if (trimmed.length > DISPLAY_NAME_MAX_LENGTH) {
    errors.push({
      field: 'displayName',
      message: `昵称最长 ${DISPLAY_NAME_MAX_LENGTH} 个字符`,
    });
    return undefined;
  }
  return trimmed;
}

export function validateRegister(payload: unknown): ValidationResult<RegisterRequest> {
  const body = readObject(payload);
  if (body === undefined) {
    return { ok: false, errors: [{ field: 'body', message: '请求体必须是 JSON 对象' }] };
  }
  const errors: FieldError[] = [];
  const email = checkEmail(readString(body, 'email'), errors);
  const password = checkPassword(readString(body, 'password'), errors);
  const displayName = checkDisplayName(readString(body, 'displayName'), errors);
  if (errors.length > 0 || email === undefined || password === undefined) {
    return { ok: false, errors };
  }
  return {
    ok: true,
    value: displayName === undefined ? { email, password } : { email, password, displayName },
  };
}

export function validateLogin(payload: unknown): ValidationResult<LoginRequest> {
  const body = readObject(payload);
  if (body === undefined) {
    return { ok: false, errors: [{ field: 'body', message: '请求体必须是 JSON 对象' }] };
  }
  const errors: FieldError[] = [];
  const email = checkEmail(readString(body, 'email'), errors);
  const password = checkPassword(readString(body, 'password'), errors);
  if (errors.length > 0 || email === undefined || password === undefined) {
    return { ok: false, errors };
  }
  return { ok: true, value: { email, password } };
}
