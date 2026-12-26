import { queryDocuments } from '../store/documentReader.ts';
import type { RequestContext as Context } from '../http/context.ts';
import { sendJson } from '../http/json.ts';
import { authorize, issuer, scopes } from './oauth.ts';

const root = '/api/open/v1';
const operations = [
  ['/spaces', 'spaces:read', '列出已授权知识库'],
  ['/spaces/:id', 'spaces:read', '读取知识库'],
  ['/spaces/:id/tree', 'documents:read', '按目录顺序返回节点和可见父级'],
  ['/documents', 'documents:read', '分页列出文档'],
  ['/documents/:id', 'documents:read', '读取文档和纯文本正文'],
  ['/documents/:id/content', 'documents:read', '读取正文与块定位'],
  ['/documents/:id/export', 'documents:read', '导出 Markdown 或纯文本'],
  ['/search', 'documents:search', '搜索名称、标题和正文'],
] as const;
function spec(ctx: Context) {
  const base = issuer(ctx);
  const query = (name: string, schema: object = { type: 'string' }) => ({
    in: 'query',
    name,
    required: name === 'q',
    schema,
  });
  const paths = Object.fromEntries(
    operations.map(([path, scope, summary]) => {
      const parameters: object[] = path.includes(':id')
        ? [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }]
        : [];
      if (path === '/search') parameters.push(query('q', { type: 'string', minLength: 1, maxLength: 200 }));
      if (path === '/search' || path === '/documents')
        parameters.push(
          query('spaceId'),
          query('cursor'),
          query('updatedSince', { type: 'string', format: 'date-time' }),
          query('limit', { type: 'integer', minimum: 1, maximum: 100, default: 30 }),
        );
      if (path.endsWith('/content') || path.endsWith('/export'))
        parameters.push(query('format', { type: 'string', enum: ['markdown', 'text'] }));
      if (path.endsWith('/content'))
        parameters.push(
          query('offset', {
            type: 'integer',
            minimum: 0,
            maximum: 999999999,
            description: '按 Unicode 码点计数，传入 offset 或 maxChars 开启分段读取',
          }),
          query('maxChars', {
            type: 'integer',
            minimum: 1,
            maximum: 30000,
            description: '分段时默认 12000，不分段时返回全文',
          }),
          query('version', {
            type: 'string',
            minLength: 1,
            maxLength: 64,
            description: '与当前已提交版本不符时返回 409',
          }),
        );
      const schema =
        path === '/spaces'
          ? 'Spaces'
          : path === '/spaces/:id'
            ? 'Space'
            : path.endsWith('/tree')
              ? 'Tree'
              : path === '/documents' || path === '/search'
                ? 'Page'
                : 'Document';
      const response = (name: string, description: string) => ({
        description,
        content: { 'application/json': { schema: ref(name) } },
      });
      return [
        path.replace(':id', '{id}'),
        {
          get: {
            summary,
            parameters,
            security: [{ oauth: [scope] }],
            responses: {
              200: response(schema, '成功'),
              ...(path.endsWith('/content') ? { 409: response('Error', '版本变化，请重新读取') } : {}),
              default: response('Error', '参数、凭证、权限或资源错误'),
            },
          },
        },
      ];
    }),
  );
  sendJson(ctx.res, 200, {
    openapi: '3.1.0',
    info: {
      title: 'RAG-Document Open API',
      version: '1.0.0',
      description: 'Authorization Code + PKCE S256，个人空间 ID 为 personal。cursor 为空时结束。',
    },
    servers: [{ url: base + root }],
    paths,
    components: {
      schemas,
      securitySchemes: {
        oauth: {
          type: 'oauth2',
          flows: {
            authorizationCode: {
              authorizationUrl: base + '/oauth/authorize',
              tokenUrl: base + '/api/oauth/token',
              scopes: Object.fromEntries(scopes.map((s) => [s, s])),
            },
          },
        },
      },
    },
  });
}
const ref = (name: string) => ({ $ref: '#/components/schemas/' + name });
const array = (items: object) => ({ type: 'array', items });
const object = (properties: object) => ({ type: 'object', properties });
const str = { type: 'string' },
  nullable = { type: ['string', 'null'] };
const summary = {
  id: str,
  name: str,
  title: str,
  spaceId: str,
  url: str,
  version: str,
  updatedAt: { ...str, format: 'date-time' },
  board: { type: 'boolean' },
};
const schemas = {
  Space: object({ id: str, name: str }),
  Spaces: object({ items: array(ref('Space')) }),
  Tree: object({ items: array(object({ id: str, name: str, documentId: nullable, parentId: nullable })) }),
  Page: object({ items: array(object({ ...summary, snippet: str })), cursor: nullable }),
  Document: object({
    ...summary,
    path: array(str),
    format: str,
    content: str,
    warning: str,
    offset: { type: 'integer' },
    nextOffset: { type: ['integer', 'null'] },
    blockIds: array(str),
    blockCount: { type: 'integer' },
    blocks: array(object({ id: str, type: str, text: str })),
  }),
  Error: object({ error: str, requestId: str, scope: str }),
};

export const openRoutes = [
  { method: 'GET', pathname: root + '/openapi.json', handler: spec },
  ...operations.map(([path, scope]) => ({
    method: 'GET',
    pathname: root + path,
    handler: async function open(ctx: Context) {
      const access = await authorize(ctx, scope, path);
      if (!access) return;
      sendJson(ctx.res, 200, await queryDocuments(access, path, ctx.url.searchParams, ctx.params.id));
    },
  })),
];
