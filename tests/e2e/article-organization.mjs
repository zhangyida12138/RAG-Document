import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { chromium } from 'playwright';
import { createServer } from 'vite';
import { databaseUrl } from '../../apps/server/src/config.ts';
import { createMysqlStores } from '../../apps/server/src/store/mysql.ts';
import { createTestServer, TEST_PASSWORD } from '../../apps/server/test/helpers.ts';

const uri = databaseUrl(process.env);
assert(uri?.startsWith('mysql://ragdoc:') && new URL(uri).hostname === '127.0.0.1' && !process.env.DATABASE_URL);
const stores = createMysqlStores(uri);
const origin = 'http://127.0.0.1:5197';
const server = await createTestServer({ stores, config: { allowedOrigins: [origin] } });
process.env.RAGDOC_SERVER_ORIGIN = server.baseUrl;
const vite = await createServer({ root: 'apps/web', server: { host: '127.0.0.1', port: 5197 } });
const ids = [];
let browser;
try {
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome' });
  const headers = { 'x-csrf-token': await server.ensureCsrf() };
  async function register() {
    const response = await server.request('/api/auth/register', {
      method: 'POST', headers, body: { email: randomUUID() + '@example.com', password: TEST_PASSWORD, displayName: '测试用户' },
    });
    assert.equal(response.status, 201);
    ids.push((await response.json()).user.id);
  }
  await register();
  const [a,b] = await Promise.all(['甲文档','乙文档'].map(title =>
    stores.notes.createNote({ ownerId: ids[0], title, content: '保留正文', createdAt: new Date() })));
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  await page.context().addCookies(server.jar.header().split('; ').map(pair => {
    const [name,value] = pair.split('=');
    return { name, value, url: origin };
  }));
  await page.goto(origin + '/library');
  const legacy = 'ragdoc.' + ids[0] + '.null.stars';
  await page.evaluate(([key,id]) => localStorage.setItem(key, JSON.stringify([id])), [legacy,a.id]);
  const menu = page.getByRole('button', {name:'管理 · 乙文档'});
  async function choose(name) {
    await menu.click();
    await page.getByRole('menuitem', {name, exact:true}).click();
  }
  await choose('置顶');
  await page.locator('[aria-label="已置顶"]').waitFor();
  await page.reload();
  await page.locator('[aria-label="已置顶"]').waitFor();
  assert.equal(await page.locator('a[href^="/#"]').first().innerText(), b.title);
  await choose('取消置顶');
  await page.locator('[aria-label="已置顶"]').waitFor({state:'detached'});
  await choose('归档');
  await menu.waitFor({state:'hidden'});
  await page.goto(origin + '/#' + b.id);
  await page.getByLabel('已归档', {exact:true}).waitFor();
  await page.locator('.tiptap').getByText('保留正文').first().waitFor();
  await page.waitForFunction(key => !localStorage.getItem(key), legacy);
  assert.deepEqual((await (await server.request('/api/favorites')).json()).ids, [a.id]);
  assert.equal(await page.getByLabel('更多操作 · 乙文档').count(), 0);
  await page.goto(origin + '/library#archived');
  await choose('取消归档');
  await menu.waitFor({state:'hidden'});
  await page.getByText('全部',{exact:true}).click();
  await menu.waitFor();
  assert.equal(await page.title(), '我的知识库');
  const documentStart = () => page.evaluate(() => performance.timeOrigin);
  const initialStart = await documentStart();
  await page.getByRole('link', { name: '回收站' }).click();
  await page.getByRole('heading', { name: '回收站' }).waitFor();
  assert.equal(await page.title(), '回收站');
  await page.getByRole('link', { name: '我的知识库' }).click();
  await menu.waitFor();
  // Hold each response until the loader has been measured, even on a fast local server.
  const hold = async path => {
    const gate = Promise.withResolvers();
    await page.route(origin + path, async route => {
      await gate.promise;
      await route.continue();
    });
    return gate.resolve;
  };
  const releaseSpace = await hold('/api/spaces');
  const releaseList = await hold('/api/notes');
  const loadingBox = () => page.locator('.page-loading').evaluate(el => {
    const rect = el.getBoundingClientRect();
    const icon = getComputedStyle(el, '::before');
    return [rect.x + rect.width / 2, rect.y + rect.height / 2, icon.width, icon.height];
  });
  await page.getByRole('link', { name: b.title }).click();
  await page.waitForURL(origin + '/#' + b.id);
  const workspaceBox = await loadingBox();
  releaseSpace();
  await page.locator('[aria-label="正在载入文档"] .page-loading').waitFor();
  const editorBox = await loadingBox();
  releaseList();
  assert.deepEqual(editorBox, workspaceBox);
  await page.locator('.tiptap').waitFor();
  assert.equal(await page.title(), b.title);
  assert.equal(await documentStart(), initialStart);
  // The admin UI is tested with an empty response, without granting the test user admin rights.
  await page.route('**/api/admin?*', route => route.fulfill({ json: { accounts: [], more: false } }));
  for (const [path, title] of [['admin', '后台管理'], ['trash', '回收站'], ['library', '我的知识库']]) {
    await page.goto(origin + '/' + path);
    await page.getByRole('link', { name: '返回工作区' }).waitFor();
    assert.equal(await page.title(), title);
    const start = await documentStart();
    await page.getByRole('link', { name: '返回工作区' }).click();
    await page.locator('.tiptap').waitFor();
    assert.equal(await documentStart(), start);
  }
  await register();
  assert.deepEqual((await (await server.request('/api/favorites')).json()).ids, []);
  const favorite = await server.request('/api/favorites', {method:'POST',headers,body:{id:a.id,starred:true}});
  assert.equal(favorite.status,404);
  const denied = await server.request('/api/library', {method:'POST',headers,body:{id:a.id,organization:'filed'}});
  assert.equal(denied.status,404);
  assert.equal((await server.request('/api/admin?article=' + a.id)).status, 404);
  page.on('dialog', dialog => dialog.accept());
  await page.goto(origin + '/library');
  const batch = async name => {
    await page.getByLabel('全选当前列表文章').check();
    await page.getByRole('button', { name, exact: true }).click();
    await menu.waitFor({state:'hidden'});
    await page.getByText('没有匹配的内容').waitFor();
  };
  await batch('批量归档');
  await page.getByText('已归档', {exact:true}).click();
  await menu.waitFor();
  await batch('批量取消归档');
  await page.getByText('全部', {exact:true}).click();
  await menu.waitFor();
  await batch('批量删除');
  assert.equal((await page.request.get(origin + '/api/trash').then(r=>r.json())).notes.length, 2);

  const tag = randomUUID();
  const docs = await Promise.all([1,2].map(i => stores.notes.createNote({
    ownerId: ids[1], title: tag + i, content: '私有正文' + i, createdAt: new Date(),
  })));
  await page.unroute('**/api/admin?*');
  assert.equal((await page.request.get(origin + '/api/admin?article=' + docs[0].id)).status(), 404);
  await stores.mysql.execute('INSERT INTO user_access VALUES (?,1,JSON_ARRAY())', [ids[0]]);
  await page.goto(origin + '/admin');
  await page.getByRole('tab',{name:'文章管理'}).click();
  await page.getByLabel('搜索',{exact:true}).fill(tag);
  for (const doc of docs) await page.getByLabel('选择 · ' + doc.title).check();
  await page.getByRole('button',{name:'查看正文'}).first().click();
  await page.getByRole('dialog').getByText(/私有正文/).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'批量删除'}).click();
  await page.getByRole('button',{name:'恢复',exact:true}).nth(1).waitFor();
  for (const doc of docs) {
    const response = await page.request.get(origin + '/api/admin?article=' + doc.id);
    assert.equal((await response.json()).text,doc.content);
  }
  await page.getByRole('button',{name:'恢复',exact:true}).first().click();
  await page.getByRole('button',{name:'移入回收站',exact:true}).waitFor();
  console.log('Article organization OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
