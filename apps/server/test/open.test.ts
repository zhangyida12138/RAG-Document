import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import { registeredClients, clientAllows } from '../src/security/clients.ts';
import { auditRead } from '../src/http/readerAudit.ts';
import { errors } from '../src/http/errors.ts';
import { project } from '../src/store/projection.ts';
import { createTestServer } from './helpers.ts';

test('registration limits both OAuth audiences and scopes and rejects malformed allowlists', () => {
  const client = { id: 'indexer', name: 'Indexer', redirect: 'https://example.com/cb' };
  const parse = (overrides: object) => registeredClients(JSON.stringify([{ ...client, ...overrides }]))[0]!;
  const reader = parse({ services: ['api'], scopes: ['documents:read'] });
  assert.ok(clientAllows(reader, 'https://notes.example.test/api/open/v1', ['documents:read']));
  assert.ok(!clientAllows(reader, 'https://notes.example.test/mcp', ['documents:read']));
  assert.ok(
    !clientAllows(reader, 'https://notes.example.test/api/open/v1', ['documents:read', 'documents:search']),
  );
  assert.ok(!clientAllows(client, 'https://notes.example.test/mcp', ['sync:read']));
  for (const invalid of [
    { services: ['other'] },
    { services: [] },
    { scopes: 'documents:read' },
    { scopes: ['unknown'] },
    { scopes: ['spaces:read', 'spaces:read'] },
  ]) {
    assert.throws(() => parse(invalid));
  }
});

test('read audit records outcomes but never serializes credentials, search text or document content', async () => {
  const identity = { user: 'reader', service: 'api' as const, client: 'indexer', token: 'secret-token' };
  const events: object[] = [];
  const record = (event: object) => events.push(event);
  const id = crypto.randomUUID();
  await auditRead(identity, '/documents/:id', id, async () => ({ content: 'secret-body' }), record);
  await assert.rejects(
    auditRead(
      identity,
      '/search',
      'secret-query',
      async () => {
        throw errors.notFound('secret-name');
      },
      record,
    ),
    { status: 404 },
  );
  await assert.rejects(
    auditRead(
      identity,
      '/documents',
      undefined,
      async () => {
        throw Error('secret-sql');
      },
      record,
    ),
  );
  assert.doesNotMatch(JSON.stringify(events), /secret/);
  assert.equal(events.length, 3);
  assert.deepEqual(
    events.map((event) => ('status' in event ? event.status : null)),
    [200, 404, 500],
  );
  assert.ok(JSON.stringify(events[0]).includes(id));
});

test('public clients require exact secure callback configuration', () => {
  const record = { id: 'demo', name: 'Demo', redirect: 'http://127.0.0.1:4000/callback' };
  assert.deepEqual(registeredClients(JSON.stringify([record])), [record]);
  assert.throws(() => registeredClients(JSON.stringify([record, record])));
  for (const redirect of [
    'http://app.example/cb',
    'https://a/#x',
    'javascript:alert(1)',
    'https://user@a/',
    'https://a/?code=1',
  ])
    assert.throws(() => registeredClients(JSON.stringify([{ ...record, redirect }])));
});

test('Markdown and text projections preserve code, blocks, columns and tables without attachment identifiers', () => {
  const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const blockId = crypto.randomUUID();
  const doc =
    'ragdoc:tiptap:1\n' +
    JSON.stringify({
      type: 'doc',
      content: [
        {
          type: 'codeBlock',
          attrs: { language: 'ts', blockId },
          content: [{ type: 'text', marks: [{ type: 'bold' }], text: 'const x = 42;' }],
        },
        {
          type: 'columns',
          content: ['左栏', '右栏'].map((text) => ({ type: 'column', content: [paragraph(text)] })),
        },
        {
          type: 'table',
          content: ['表头', '数据'].map((text, i) => ({
            type: 'tableRow',
            content: [{ type: i ? 'tableCell' : 'tableHeader', content: [paragraph(text)] }],
          })),
        },
        {
          type: 'paragraph',
          content: ['localMedia', 'pageReference', 'image'].map((type) => ({
            type,
            attrs: { id: 'secret', targetId: 'secret', src: 'secret' },
          })),
        },
        { type: 'inlineBoard', attrs: { id: 'secret' } },
      ],
    });
  for (const format of ['markdown', 'text'] as const) {
    const result = project(doc, format);
    assert.match(result.content, /左栏[\s\S]*右栏[\s\S]*表头[\s\S]*数据/);
    assert.equal(result.blocks[0]?.id, blockId);
    assert.doesNotMatch(JSON.stringify(result), /secret/);
    if (format === 'markdown') {
      assert.ok(result.content.includes('```ts\nconst x = 42;\n```'));
      assert.match(result.content, /\|.*表头.*\|/);
    }
    assert.equal(project('ragdoc:canvas:1', format).content, '');
    assert.equal(project('', format).content, '');
    assert.doesNotMatch(project(MARKDOWN_PREFIX + '![图](/api/media/secret)', format).content, /secret/);
  }
  assert.equal(project(MARKDOWN_PREFIX + '# 中文', 'text').content, '中文');
});

test('discovery and OpenAPI are public, document API never falls back to a cookie', async (t) => {
  const s = await createTestServer({ config: { allowedOrigins: ['https://notes.example.test'] } });
  t.after(() => s.close());
  const metadata = (await (await s.request('/.well-known/oauth-authorization-server')).json()) as {
    code_challenge_methods_supported: string[];
  };
  assert.deepEqual(metadata.code_challenge_methods_supported, ['S256']);
  const spec = (await (await s.request('/api/open/v1/openapi.json')).json()) as { paths: object };
  assert.equal(Object.keys(spec.paths).length, 8);
  const published = await readFile(new URL('../../../docs/openapi.json', import.meta.url), 'utf8');
  assert.deepEqual(spec, JSON.parse(published));
  const res = await s.request('/api/open/v1/documents');
  assert.equal(res.status, 401);
  assert.equal(((await res.json()) as { error: string }).error, 'invalid_token');
  assert.equal((await s.request('/api/oauth/consent', { method: 'POST' })).status, 403);
});
