/**
 * 极简路由表：精确路径优先 + 单段 :param 占位，命中不足时区分 404 与 405。
 *
 * - 静态路径走哈希表，行为与之前完全一致（含末尾斜杠敏感）。
 * - 占位段只支持整段参数（如 /api/notes/:id），不做通配与正则，
 *   避免把路由层养成一个框架；空段（`//`）不会被当成参数。
 */

import type { RequestContext } from './context.ts';

export type RouteHandler = (ctx: RequestContext) => Promise<void> | void;

export type Route = {
  method: string;
  pathname: string;
  handler: RouteHandler;
};

export type RouteMatch =
  | { kind: 'matched'; handler: RouteHandler; params: Record<string, string> }
  | { kind: 'method-not-allowed'; allowedMethods: string[] }
  | { kind: 'not-found' };

export type Router = {
  match: (method: string, pathname: string) => RouteMatch;
};

type DynamicRoute = {
  segments: readonly string[];
  methods: Map<string, RouteHandler>;
};

/** 整段占位：`/api/notes/:id` 里的 `:id`。 */
function isParamSegment(segment: string): boolean {
  return segment.length > 1 && segment.startsWith(':');
}

/** 非法百分号编码（如 `/api/notes/%E0`）按「不匹配」处理，避免冒出 500。 */
function safeDecode(segment: string): string | undefined {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
}

/**
 * 逐段比对，段数必须一致；占位段要求实参非空。
 * 用原生 split('/') 保留首段空串，因此 `//` 与末尾斜杠不会被"吸附"到参数上。
 */
function matchSegments(
  pattern: readonly string[],
  actual: readonly string[],
): Record<string, string> | undefined {
  if (pattern.length !== actual.length) return undefined;
  const params: Record<string, string> = {};
  for (let index = 0; index < pattern.length; index += 1) {
    const expected = pattern[index] ?? '';
    const received = actual[index] ?? '';
    if (isParamSegment(expected)) {
      if (received.length === 0) return undefined;
      const decoded = safeDecode(received);
      if (decoded === undefined) return undefined;
      params[expected.slice(1)] = decoded;
      continue;
    }
    if (expected !== received) return undefined;
  }
  return params;
}

export function createRouter(routes: readonly Route[]): Router {
  const table = new Map<string, Map<string, RouteHandler>>();
  const dynamic: DynamicRoute[] = [];
  const dynamicKeys = new Set<string>();

  for (const route of routes) {
    const method = route.method.toUpperCase();
    const segments = route.pathname.split('/');
    if (segments.some(isParamSegment)) {
      const key = `${segments.join('/')}#${method}`;
      if (dynamicKeys.has(key)) {
        throw new Error(`重复注册的路由：${method} ${route.pathname}`);
      }
      dynamicKeys.add(key);
      const existing = dynamic.find((item) => item.segments.join('/') === segments.join('/'));
      const bucket = existing ?? { segments, methods: new Map<string, RouteHandler>() };
      bucket.methods.set(method, route.handler);
      if (existing === undefined) dynamic.push(bucket);
      continue;
    }

    const methods = table.get(route.pathname);
    if (methods === undefined) {
      table.set(route.pathname, new Map([[method, route.handler]]));
      continue;
    }
    if (methods.has(method)) {
      throw new Error(`重复注册的路由：${method} ${route.pathname}`);
    }
    methods.set(method, route.handler);
  }

  return {
    match(method, pathname) {
      const upper = method.toUpperCase();
      const staticMethods = table.get(pathname);
      if (staticMethods !== undefined) {
        const handler = staticMethods.get(upper);
        if (handler !== undefined) {
          return { kind: 'matched', handler, params: {} };
        }
        return { kind: 'method-not-allowed', allowedMethods: [...staticMethods.keys()] };
      }

      if (dynamic.length === 0) {
        return { kind: 'not-found' };
      }
      const actual = pathname.split('/');
      const allowed = new Set<string>();
      for (const route of dynamic) {
        const params = matchSegments(route.segments, actual);
        if (params === undefined) continue;
        const handler = route.methods.get(upper);
        if (handler !== undefined) {
          return { kind: 'matched', handler, params };
        }
        for (const allowedMethod of route.methods.keys()) {
          allowed.add(allowedMethod);
        }
      }
      if (allowed.size > 0) {
        return { kind: 'method-not-allowed', allowedMethods: [...allowed] };
      }
      return { kind: 'not-found' };
    },
  };
}
