/**
 * 固定窗口限流（进程内存），见 docs/auth-design.md §5。
 *
 * 时钟由调用方传入，便于测试注入假时钟；阈值来自 AppConfig，可被测试覆盖。
 */

export type RateLimitRule = {
  /** 窗口内允许的次数上限。 */
  limit: number;
  /** 窗口长度（毫秒）。 */
  windowMs: number;
};

export type RateLimitResult = {
  allowed: boolean;
  /** 超限时建议的 Retry-After（秒，至少 1）。 */
  retryAfterSeconds: number;
  remaining: number;
};

type Window = {
  count: number;
  resetAt: number;
};

const PRUNE_THRESHOLD = 5_000;

export class FixedWindowRateLimiter {
  private readonly windows = new Map<string, Window>();

  /** 计数一次；返回是否放行。必须在代价高昂的操作（scrypt）之前调用。 */
  consume(key: string, rule: RateLimitRule, nowMs: number): RateLimitResult {
    if (this.windows.size > PRUNE_THRESHOLD) {
      this.prune(nowMs);
    }
    const current = this.windows.get(key);
    const window =
      current !== undefined && current.resetAt > nowMs
        ? current
        : { count: 0, resetAt: nowMs + rule.windowMs };
    window.count += 1;
    this.windows.set(key, window);
    if (window.count > rule.limit) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((window.resetAt - nowMs) / 1000)),
      };
    }
    return { allowed: true, remaining: rule.limit - window.count, retryAfterSeconds: 0 };
  }

  reset(key?: string): void {
    if (key === undefined) {
      this.windows.clear();
      return;
    }
    this.windows.delete(key);
  }

  /** 清理已经过期的窗口，避免内存无界增长。 */
  prune(nowMs: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= nowMs) {
        this.windows.delete(key);
      }
    }
  }
}
