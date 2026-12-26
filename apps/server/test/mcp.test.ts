import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createReaderServer } from '../src/routes/mcp.ts';
import { queryDocuments, readWindow, type Access } from '../src/store/documentReader.ts';
import { createTestServer } from './helpers.ts';

test('MCP windows preserve Unicode code points at every boundary, including empty and final pages', () => {
  const text = '😀A中文👩‍💻𠮷\n';
  const points = Array.from(text);
  for (let offset = 0; offset <= points.length; offset++) {
    for (const limit of [1, 2, 3, 12000]) {
      assert.deepEqual(readWindow(text, offset, limit), {
        content: points.slice(offset, offset + limit).join(''),
        offset,
        nextOffset: offset + limit < points.length ? offset + limit : null,
      });
    }
  }
  assert.equal(readWindow('', 0, 1).nextOffset, null);
  assert.throws(() => readWindow(text, points.length + 1, 1), { status: 400 });
});

function access(...scopes: string[]): Access {
  return {
    base: 'https://notes.example.test',
    user: 'viewer',
    client: 'test-app',
    service: 'mcp',
    spaces: [{ id: 'personal', name: '个人' }],
    granted: new Set(scopes),
    permissions: { admin: false, denied: [] },
    cancelled: () => false,
    db: {
      execute() {
        throw Error('Unexpected database query');
      },
    } as unknown as Access['db'],
  };
}
test('MCP discovery challenges unauthenticated POST and rejects cross-origin calls before token processing', async (t) => {
  const s = await createTestServer();
  t.after(() => s.close());
  const res = await s.request('/mcp', { method: 'POST', body: {} });
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate') ?? '', /oauth-protected-resource\/mcp"/);
  const meta = (await (await s.request('/.well-known/oauth-protected-resource/mcp')).json()) as {
    resource: string;
    scopes_supported: string[];
  };
  assert.equal(meta.resource, s.config.allowedOrigins[0] + '/mcp');
  assert.deepEqual(meta.scopes_supported, ['spaces:read', 'documents:read', 'documents:search']);
  assert.equal(
    (await s.request('/mcp', { method: 'POST', origin: 'https://foreign.example', body: {} })).status,
    403,
  );
  assert.equal((await s.request('/api/oauth/consent', { method: 'POST' })).status, 403);
});

test('MCP client only discovers tools and resources within its granted scope', async (t) => {
  const [left, right] = InMemoryTransport.createLinkedPair();
  const server = createReaderServer(access('spaces:read'));
  const client = new Client({ name: 'test', version: '1' });
  t.after(async () => {
    await client.close();
    await server.close();
  });
  await server.connect(left);
  await client.connect(right);
  const tools = (await client.listTools()).tools;
  assert.deepEqual(
    tools.map((t) => t.name),
    ['list_spaces'],
  );
  assert.equal(tools[0]?.annotations?.readOnlyHint, true);
  const result = await client.callTool({ name: 'list_spaces', arguments: {} });
  assert.deepEqual(result.structuredContent, { items: [{ id: 'personal', name: '个人' }] });
  assert.deepEqual((await client.listResourceTemplates()).resourceTemplates, []);
  await assert.rejects(client.readResource({ uri: 'ragdoc://spaces/personal/tree' }));
});

test('service blocks missing scopes, invisible spaces and forbidden Markdown before querying documents', async () => {
  const viewer = access('documents:read');
  await assert.rejects(queryDocuments(viewer, '/search', new URLSearchParams({ q: 'private' })), {
    status: 404,
  });
  await assert.rejects(queryDocuments(viewer, '/spaces/:id/tree', undefined, 'other'), { status: 404 });
  viewer.permissions.denied.push('export');
  await assert.rejects(
    queryDocuments(viewer, '/documents/:id/content', new URLSearchParams({ format: 'markdown' }), 'note'),
    { status: 403 },
  );
  await assert.rejects(queryDocuments(viewer, '/documents', new URLSearchParams({ limit: '101' })), {
    status: 400,
  });
});

test('sparse search yields a continuation after 256 rows and resumes at the first unseen hit', async () => {
  const viewer = access('documents:search');
  const id = (n: number) => String(n).padStart(36, '0');
  let calls = 0;
  viewer.db = {
    execute(_query: string, values: string[]) {
      calls++;
      const start = Number(values.at(-1));
      return [
        Array.from({ length: Math.min(16, 257 - start) }, (_, i) => {
          const n = start + i + 1;
          return {
            id: id(n),
            title: 'test',
            name: 'test',
            updatedAt: new Date(0),
            content: n === 257 ? 'a+b(1)' : 'other',
            spaceId: 'personal',
          };
        }),
      ];
    },
  } as unknown as Access['db'];
  const p = new URLSearchParams({ q: 'a+b(1)' });
  const first = await queryDocuments(viewer, '/search', p);
  assert.ok('cursor' in first && first.cursor === id(256));
  assert.deepEqual(first.items, []);
  assert.equal(calls, 16);
  p.set('cursor', first.cursor);
  const next = await queryDocuments(viewer, '/search', p);
  assert.ok('cursor' in next && next.cursor === null);
  assert.equal(next.items.length, 1);
  assert.equal((next.items[0] as { id: string }).id, id(257));
});
