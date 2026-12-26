import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

export async function testMcp({
  origin,
  client,
  browser,
  email,
  password,
  a,
  teamNote,
  exchange,
  read,
  apiToken,
}) {
  const endpoint = new URL('/mcp', origin);
  const state = randomUUID();
  let tokens, verifier, login;
  const provider = {
    redirectUrl: client.redirect,
    clientMetadata: { redirect_uris: [client.redirect], token_endpoint_auth_method: 'none' },
    clientInformation: () => ({ client_id: client.id }),
    state: () => state,
    tokens: () => tokens,
    saveTokens: (t) => {
      tokens = t;
    },
    redirectToAuthorization: (url) => {
      login = url;
    },
    codeVerifier: () => verifier,
    saveCodeVerifier: (v) => {
      verifier = v;
    },
  };
  const makeClient = () => new Client({ name: 'rag-reader-integration', version: '1.0.0' });
  const first = makeClient();
  const transport = new StreamableHTTPClientTransport(endpoint, { authProvider: provider });
  await assert.rejects(first.connect(transport), UnauthorizedError);
  assert.equal(login.origin, origin);
  assert.equal(login.searchParams.get('resource'), endpoint.href);
  const page = await browser.newPage();
  page.setDefaultTimeout(12000);
  await page.route(client.redirect + '*', (route) =>
    route.fulfill({ body: 'Connected', contentType: 'text/plain' }),
  );
  await page.goto(login.href);
  await page.fill('[name=email]', email);
  await page.fill('[name=password]', password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByText(/MCP · Agent/).waitFor();
  await page.getByText('个人空间（含单篇分享）').click();
  await page.getByRole('button', { name: '允许访问' }).click();
  await page.waitForURL(client.redirect + '*');
  const callback = new URL(page.url());
  assert.equal(callback.searchParams.get('state'), state);
  await transport.finishAuth(callback.searchParams.get('code'));
  await first.close();
  await page.close();
  assert.ok(tokens.access_token);
  await read(tokens, '/spaces', 401);
  const request = async (t, headers = {}) =>
    fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + t.access_token, ...headers },
      body: '{}',
    });
  assert.equal((await request(apiToken)).status, 401);
  assert.equal((await request(tokens, { origin: 'https://untrusted.invalid' })).status, 403);
  const refresh = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token };
  assert.equal((await exchange(refresh, 400)).error, 'invalid_target');
  tokens = await exchange({ ...refresh, resource: endpoint.href });
  const agent = makeClient();
  await agent.connect(
    new StreamableHTTPClientTransport(endpoint, {
      requestInit: { headers: { Authorization: 'Bearer ' + tokens.access_token } },
    }),
  );
  try {
    const names = (await agent.listTools()).tools.map((t) => t.name).sort();
    assert.deepEqual(names, [
      'get_document_tree',
      'list_documents',
      'list_recent_documents',
      'list_spaces',
      'read_document',
      'search_documents',
    ]);
    const call = (name, args = {}) => agent.callTool({ name, arguments: args });
    const run = async (name, args) => {
      const result = await call(name, args);
      assert.ok(!result.isError, JSON.stringify(result.content));
      return result.structuredContent;
    };
    assert.equal((await run('list_spaces')).items.length, 1);
    assert.ok((await run('get_document_tree', { spaceId: 'personal' })).items.some((n) => n.id === a.id));
    assert.equal((await run('list_documents', { limit: 1 })).items.length, 1);
    const recent = (await run('list_recent_documents')).items;
    assert.ok(recent.length >= 2 && recent.every((r, i) => !i || r.updatedAt <= recent[i - 1].updatedAt));
    assert.equal((await run('search_documents', { q: '中文草稿' })).items[0].id, a.id);
    const part = await run('read_document', { id: a.id, maxChars: 5 });
    const tail = await run('read_document', { id: a.id, version: part.version, offset: part.nextOffset });
    assert.equal(part.content + tail.content, a.content);
    assert.ok((await call('read_document', { id: a.id, version: 'old' })).isError);
    assert.ok((await call('read_document', { id: teamNote.id })).isError);
    assert.equal((await agent.listResources()).resources.length, 1);
    assert.equal((await agent.listResourceTemplates()).resourceTemplates.length, 2);
    for (const uri of ['ragdoc://spaces/list', 'ragdoc://spaces/personal/tree', 'ragdoc://documents/' + a.id])
      assert.ok((await agent.readResource({ uri })).contents[0].text);
    await assert.rejects(agent.readResource({ uri: 'ragdoc://documents/' + teamNote.id }));
    await exchange({ token: tokens.refresh_token }, 200, 'revoke');
    await assert.rejects(agent.listTools(), { code: 401 });
    assert.equal((await request(tokens)).status, 401);
    console.log('MCP SDK discovery, browser PKCE, audience isolation, 6 tools, resources, revocation OK');
  } finally {
    await agent.close();
  }
}
