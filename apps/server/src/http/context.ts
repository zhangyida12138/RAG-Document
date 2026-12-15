/**
 * 单次请求的上下文（路由处理器收到的唯一入参）。
 *
 * 单独成文件，避免 app.ts ↔ router.ts ↔ routes/*.ts 之间的循环依赖。
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AppConfig } from '../config.ts';
import type { FixedWindowRateLimiter } from '../security/rate-limit.ts';
import type { Stores } from '../store/types.ts';

export type RequestContext = {
  actor?: string;
  broadcast?: (id: string, update?: Uint8Array) => Promise<void>;
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  method: string;
  cookies: Record<string, string>;
  /** 路由占位段解析结果（如 `/api/notes/:id` → `{ id }`）；无占位时为空对象。 */
  params: Record<string, string>;
  /** 客户端 IP（TRUST_PROXY=true 时取 X-Forwarded-For 首项）。 */
  clientIp: string;
  /** 本次请求的时间戳（epoch ms），来自 config.now()。 */
  now: number;
  config: AppConfig;
  stores: Stores;
  limiter: FixedWindowRateLimiter;
};
