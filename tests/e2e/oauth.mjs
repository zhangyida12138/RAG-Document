import assert from 'node:assert/strict';
import { testMcp } from './mcp.mjs';
import { demo, redirect } from '../../scripts/agent-reader.mjs';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { databaseUrl } from '../../apps/server/src/config.ts';
import { createMysqlStores } from '../../apps/server/src/store/mysql.ts';
import { hashPassword } from '../../apps/server/src/security/password.ts';
import { createTestServer, TEST_PASSWORD } from '../../apps/server/test/helpers.ts';

const uri = databaseUrl(process.env);
assert(
  uri?.startsWith('mysql://ragdoc:') && new URL(uri).hostname === '127.0.0.1' && !process.env.DATABASE_URL,
);
const stores = createMysqlStores(uri),
  db = stores.mysql;
const origin = 'http://127.0.0.1:5198';
const client = {
  id: 'rag-test',
  name: '检索助手',
  redirect: origin + '/callback',
  launch: origin + '/connect',
};
const server = await createTestServer({
  stores,
  config: { allowedOrigins: [origin], oauthClients: [client, { id: 'sample', name: '接入示例', redirect }] },
});
process.env.RAGDOC_SERVER_ORIGIN = server.baseUrl;
const vite = await createServer({ root: 'apps/web', server: { host: '127.0.0.1', port: 5198 } });
const emails = [randomUUID() + '@example.com', randomUUID() + '@example.com'];
let browser;
try {
  await vite.listen();
  const passwordHash = await hashPassword(TEST_PASSWORD);
  const [user, other] = await Promise.all(
    emails.map((email) => stores.users.create({ email, displayName: '测试', passwordHash })),
  );
  const team = randomUUID();
  for (let n = 0; n < 7; n++)
    await db.execute('INSERT INTO spaces(id,owner_id,name) VALUES (?,?,?)', [
      randomUUID(),
      user.id,
      '工作区' + n,
    ]);
  await db.execute('INSERT INTO spaces(id,owner_id,name) VALUES (?,?,?)', [team, other.id, '项目组']);
  await db.execute("INSERT INTO space_members VALUES (?,?,'reader')", [team, user.id]);
  const note = (title, content = '', ownerId = user.id, spaceId = null, parentId = null) =>
    stores.notes.createNote({ title, content, ownerId, spaceId, parentId, createdAt: new Date() });
  const a = await note('中文草稿', 'const a = f(1);');
  const b = await note('空白');
  const parent = await note('隐私父级', '', other.id);
  const shared = await note('单篇', '中文', other.id, null, parent.id);
  const child = await note('隐私子级', '', other.id, null, shared.id);
  const teamNote = await note('团队', '中文', other.id, team);
  const draft = await note('他人草稿', '中文', other.id, team);
  await db.execute('UPDATE publications SET published=1 WHERE node_id IN (?,?,?,?)', [
    parent.id,
    shared.id,
    child.id,
    teamNote.id,
  ]);
  await db.execute("INSERT INTO note_shares VALUES (?,?,'reader')", [shared.id, user.id]);
  await db.execute('UPDATE knowledge_nodes SET name=? WHERE id=?', ['侧栏专名', a.id]);

  const verifier = randomBytes(32).toString('base64url');
  const params = new URLSearchParams({
    client_id: client.id,
    redirect_uri: client.redirect,
    response_type: 'code',
    state: 'stateABC',
    scope: 'spaces:read documents:read documents:search',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  page.setDefaultTimeout(15000);
  await page.route(client.redirect + '*', (route) =>
    route.fulfill({ body: 'Callback', contentType: 'text/plain' }),
  );
  const button = (name) => page.getByRole('button', { name, exact: true }).first();
  const authorize = origin + '/oauth/authorize?' + params;
  await page.goto(authorize);
  await page.fill('[name=email]', user.email);
  await page.fill('[name=password]', TEST_PASSWORD);
  await button('登录').click();
  await page.getByText(client.name, { exact: true }).waitFor();
  assert.equal(await button('允许访问').isDisabled(), true);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.getByText('个人空间（含单篇分享）').click();
  await page.getByLabel('筛选知识库').fill('工作区6');
  await page.getByText('工作区6', { exact: true }).click();
  assert.ok(await button('允许访问').isDisabled());
  await button('显示隐藏的 1 项').click();
  assert.ok(await button('允许访问').isEnabled());
  await button('清空选择').click();
  assert.ok(await button('允许访问').isDisabled());
  await button('拒绝').click();
  await page.waitForURL(client.redirect + '*');
  assert.equal(new URL(page.url()).searchParams.get('error'), 'access_denied');
  await page.goto(authorize);
  await page.getByText('个人空间（含单篇分享）').click();
  await button('允许访问').click();
  await page.waitForURL(client.redirect + '*');
  const target = new URL(page.url());
  assert.equal(target.searchParams.get('state'), 'stateABC');
  const code = target.searchParams.get('code');
  assert.ok(code);
  const api = page.request;
  const csrf = (await (await api.get(origin + '/api/auth/csrf')).json()).csrfToken;
  const post = (path, data) => api.post(origin + path, { data, headers: { 'x-csrf-token': csrf } });
  const grant = async (scope, spaces = ['personal']) => {
    const query = new URLSearchParams(params);
    query.set('scope', scope);
    const response = await post('/api/oauth/consent?' + query, { userId: user.id, allow: true, spaces });
    assert.equal(response.status(), 200);
    return new URL((await response.json()).location).searchParams.get('code');
  };
  const invalid = new URLSearchParams(params);
  invalid.set('redirect_uri', client.redirect + '/wrong');
  assert.equal((await api.get(origin + '/api/oauth/consent?' + invalid)).status(), 400);
  assert.equal((await api.get(origin + '/api/open/v1/documents')).status(), 401);
  assert.equal((await api.get(origin + '/.well-known/oauth-authorization-server')).status(), 200);
  const exchange = async (data, status = 200, path = 'token') => {
    const res = await fetch(server.baseUrl + '/api/oauth/' + path, {
      method: 'POST',
      body: new URLSearchParams({ client_id: client.id, ...data }),
    });
    assert.equal(res.status, status);
    return res.json();
  };
  const redeem = (code) => ({
    grant_type: 'authorization_code',
    code,
    redirect_uri: client.redirect,
    code_verifier: verifier,
  });
  const refresh = (t) => ({ grant_type: 'refresh_token', refresh_token: t.refresh_token });
  const read = async (t, path, status = 200) => {
    const res = await fetch(server.baseUrl + '/api/open/v1' + path, {
      headers: { Authorization: 'Bearer ' + t.access_token },
    });
    assert.equal(res.status, status, path);
    return res.json();
  };
  assert.equal(
    (await exchange({ ...redeem(code), code_verifier: 'A'.repeat(43) }, 400)).error,
    'invalid_grant',
  );
  await exchange({ ...redeem(code), redirect_uri: client.redirect + 'x' }, 400);
  const appStatus = async () => (await (await api.get(origin + '/api/oauth/apps')).json()).apps[0].status;
  assert.equal(await appStatus(), 'pending');
  const t = await exchange(redeem(code));
  assert.equal(await appStatus(), 'active');
  client.scopes = ['spaces:read'];
  assert.equal(await appStatus(), 'blocked');
  await read(t, '/spaces', 401);
  await exchange(refresh(t), 400);
  assert.equal((await api.get(origin + '/api/oauth/consent?' + params)).status(), 400);
  delete client.scopes;
  client.services = ['mcp'];
  await read(t, '/documents', 401);
  delete client.services;
  await read(t, '/spaces');
  await read(t, '/documents?limit=20&limit=1', 400);
  await read(t, '/documents?limit=1e1', 400);
  await testMcp({
    origin,
    client,
    browser,
    email: user.email,
    password: TEST_PASSWORD,
    a,
    teamNote,
    exchange,
    read,
    apiToken: t,
  });
  for (const mode of ['api', 'mcp']) {
    const result = await demo({
      base: origin,
      clientId: 'sample',
      mode,
      query: '中文草稿',
      open: async (url) => {
        await page.goto(url);
        await page.getByText('个人空间（含单篇分享）').click();
        await button('允许访问').click();
        await page.waitForURL(redirect + '*');
      },
    });
    assert.equal(result.preview, a.content);
    assert.equal(result.url, origin + '/#' + a.id);
  }
  console.log('Loopback example clients API + MCP OK');
  await exchange(redeem(code), 400);
  assert.equal((await read(t, '/spaces')).items.length, 1);
  assert.equal((await read(t, '/spaces/personal')).id, 'personal');
  assert.equal((await read(t, '/spaces/personal/tree')).items.find((n) => n.id === shared.id).parentId, null);
  const first = await read(t, '/documents?limit=1');
  const next = await read(t, '/documents?cursor=' + first.cursor);
  assert.equal(next.items.length, 2);
  assert.ok(!next.items.some((n) => n.id === first.items[0].id));
  assert.equal((await read(t, '/documents/' + b.id + '/content')).content, '');
  const path = '/documents/' + a.id + '/content';
  const segment = await read(t, path + '?maxChars=5');
  assert.equal(segment.nextOffset, 5);
  assert.ok(!('blocks' in segment));
  const tail = await read(t, path + '?offset=5&version=' + segment.version);
  assert.equal(segment.content + tail.content, a.content);
  assert.equal(tail.nextOffset, null);
  await read(t, path + '?offset=5000', 400);
  await read(t, path + '?maxChars=30001', 400);
  await db.execute('UPDATE notes SET updated_at=updated_at+INTERVAL 1 SECOND WHERE id=?', [a.id]);
  assert.equal((await read(t, path + '?offset=5&version=' + segment.version, 409)).error, 'version_conflict');
  assert.deepEqual((await read(t, '/documents/' + shared.id + '/export')).path, ['单篇']);
  assert.equal((await read(t, '/documents/' + a.id + '/export?format=text')).content, a.content);
  for (const n of [parent, child, teamNote, draft]) await read(t, '/documents/' + n.id, 404);
  for (const q of ['侧栏专名', '中文草稿', 'f(1);'])
    assert.equal((await read(t, '/search?q=' + encodeURIComponent(q))).items[0].id, a.id);
  assert.equal((await read(t, '/search?q=中文&updatedSince=2099-01-01')).items.length, 0);
  assert.ok((await read(t, '/search?q=中文&limit=1')).cursor);
  await db.execute('DELETE FROM note_shares WHERE note_id=?', [shared.id]);
  await read(t, '/documents/' + shared.id, 404);
  const teamToken = await exchange(redeem(await grant('documents:read', [team])));
  await read(teamToken, '/spaces', 403);
  await read(teamToken, '/documents/' + teamNote.id);
  await read(teamToken, '/documents/' + draft.id, 404);
  await db.execute('DELETE FROM space_members WHERE space_id=?', [team]);
  await read(teamToken, '/documents/' + teamNote.id, 404);
  await exchange({ token: teamToken.access_token }, 200, 'revoke');
  await exchange(refresh(teamToken), 400);
  await db.execute('INSERT INTO user_access VALUES (?,0,\'["export"]\')', [user.id]);
  await read(t, '/documents/' + a.id + '/export', 403);
  await read(t, '/documents/' + a.id + '/content?format=markdown', 403);
  await db.execute('DELETE FROM user_access WHERE user_id=?', [user.id]);
  await stores.users.updateStatus(user.id, 'disabled', new Date());
  await read(t, '/spaces', 401);
  await stores.users.updateStatus(user.id, 'active', new Date());
  const rotated = await exchange(refresh(t));
  await read(t, '/spaces', 401);
  await read(rotated, '/spaces');
  await exchange(refresh(t), 400);
  await read(rotated, '/spaces', 401);
  await exchange(refresh(rotated), 400);
  const race = await exchange(redeem(await grant('spaces:read')));
  const concurrent = await Promise.all(
    [1, 2].map(() =>
      fetch(server.baseUrl + '/api/oauth/token', {
        method: 'POST',
        body: new URLSearchParams({ client_id: client.id, ...refresh(race) }),
      }),
    ),
  );
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 400]);
  await read(await concurrent.find((r) => r.ok).json(), '/spaces', 401);
  const expired = await grant('spaces:read');
  await db.execute(
    'UPDATE oauth_grants SET expires_at=UTC_TIMESTAMP() - INTERVAL 1 DAY WHERE user_id=? AND code_hash IS NOT NULL',
    [user.id],
  );
  await exchange(redeem(expired), 400);
  const short = await exchange(redeem(await grant('spaces:read')));
  await db.execute('UPDATE oauth_grants SET access_until=UTC_TIMESTAMP() - INTERVAL 1 DAY WHERE user_id=?', [
    user.id,
  ]);
  await read(short, '/spaces', 401);
  await exchange({ token: short.refresh_token }, 200, 'revoke');
  console.log('PKCE, rotation, replay, scope, account, space and document visibility OK');

  const active = await exchange(redeem(await grant('spaces:read')));
  await read(active, '/spaces');
  await read(active, '/documents', 403);
  await read(active, '/search?q=test', 403);
  await page.setViewportSize({ width: 1280, height: 800 });
  const example = await note(
    '代码高亮',
    'ragdoc:tiptap:1\n' +
      JSON.stringify({
        type: 'doc',
        content: [
          {
            type: 'codeBlock',
            attrs: { language: 'javascript' },
            content: [{ type: 'text', text: 'const demo = 123;' }],
          },
        ],
      }),
  );
  await page.goto(origin + '/#' + example.id);
  await page.locator('.tiptap pre .hljs-keyword').first().waitFor();
  assert.equal(await page.locator('.tiptap pre code').first().textContent(), 'const demo = 123;');
  await button('设置').click();
  await page.getByRole('menuitem', { name: '已授权应用' }).click();
  await page.getByText(client.name, { exact: true }).waitFor();
  page.once('dialog', (d) => d.accept());
  await button('撤销授权').click();
  await page.getByText(/暂无有效授权/).waitFor();
  await read(active, '/spaces', 401);
  const previous = await exchange(redeem(await grant('spaces:read')));
  await page.route(client.launch, (route) =>
    route.fulfill({ body: 'Start authorization', contentType: 'text/plain' }),
  );
  await page.keyboard.press('Escape');
  await button('设置').click();
  await page.getByRole('menuitem', { name: '已授权应用' }).click();
  page.once('dialog', (d) => d.accept());
  await button('重新授权').click();
  await page.waitForURL(client.launch);
  await read(previous, '/spaces', 401);
  const after = await exchange(redeem(await grant('spaces:read')));
  assert.ok((await post('/api/auth/logout', {})).ok());
  await read(after, '/spaces');
  await exchange({ token: after.refresh_token }, 200, 'revoke');
  await read(after, '/spaces', 401);
  console.log('Chrome login, consent, settings, revocation and logout separation OK');
} finally {
  await browser?.close();
  await vite.close();
  await db.execute(
    'UPDATE knowledge_nodes SET parent_id=NULL WHERE owner_id IN (SELECT id FROM users WHERE email IN (?,?))',
    emails,
  );
  await db.execute('DELETE FROM users WHERE email IN (?,?)', emails);
  await server.close();
}
