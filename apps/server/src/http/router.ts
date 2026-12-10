/** 极简路由表：精确路径 + 方法匹配，命中不足时区分 404 与 405。 */

import type { RequestContext } from './context.ts';

export type RouteHandler = (ctx: RequestContext) => Promise<void> | void;

export type Route = {
  method: string;
  pathname: string;
  handler: RouteHandler;
};

export type RouteMatch =
  | { kind: 'matched'; handler: RouteHandler }
  | { kind: 'method-not-allowed'; allowedMethods: string[] }
  | { kind: 'not-found' };

export type Router = {
  match: (method: string, pathname: string) => RouteMatch;
};

export function createRouter(routes: readonly Route[]): Router {
  const table = new Map<string, Map<string, RouteHandler>>();
  for (const route of routes) {
    const method = route.method.toUpperCase();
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
      const methods = table.get(pathname);
      if (methods === undefined) {
        return { kind: 'not-found' };
      }
      const handler = methods.get(method.toUpperCase());
      if (handler !== undefined) {
        return { kind: 'matched', handler };
      }
      return { kind: 'method-not-allowed', allowedMethods: [...methods.keys()] };
    },
  };
}
