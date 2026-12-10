import type { AuthResponse, LoginRequest, PublicUser } from '@ragdoc/contracts';

import { ApiError, postJson, requestJson } from './http.ts';

/** GET /api/auth/session 的响应体（见 apps/server/src/routes/auth.ts 的 SessionResponse）。 */
export type SessionSummary = {
  id: string;
  createdAt: string;
  lastUsedAt: string;
  expiresAt: string;
};

export type SessionResponse = {
  user: PublicUser;
  session: SessionSummary;
};

/**
 * 探测当前会话：未登录（401 UNAUTHENTICATED）返回 null，其余错误向上抛，
 * 由调用方决定是否降级为「未登录」。
 */
export async function fetchSession(): Promise<SessionResponse | null> {
  try {
    return await requestJson<SessionResponse>('/api/auth/session', { method: 'GET' });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'UNAUTHENTICATED') {
      return null;
    }
    throw error;
  }
}

export async function login(credentials: LoginRequest): Promise<AuthResponse> {
  return await postJson<AuthResponse>('/api/auth/login', credentials);
}

export async function logout(): Promise<void> {
  await postJson<{ ok: boolean }>('/api/auth/logout', {});
}
