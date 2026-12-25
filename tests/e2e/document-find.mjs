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
const origin = 'http://127.0.0.1:5199';
const server = await createTestServer({ stores, config: { allowedOrigins: [origin] } });
process.env.RAGDOC_SERVER_ORIGIN = server.baseUrl;
const vite = await createServer({ root: 'apps/web', server: { host: '127.0.0.1', port: 5199 } });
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
    stores.notes.createNote({ ownerId: ids[0], title, content: 'Rag.rag RAG.测试', createdAt: new Date() })));
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000);
  await page.context().addCookies(server.jar.header().split('; ').map(pair => {
    const [name,value] = pair.split('=');
    return { name, value, url: origin };
  }));


  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin+'/#'+a.id);
  const body = page.locator('.tiptap');
  await body.getByText('Rag.rag RAG.测试').waitFor();
  const filter = page.getByLabel('搜索文档名');
  await filter.fill('乙');
  await page.locator('button[title="乙文档"] mark').waitFor();
  assert.equal(await page.locator('button[title="甲文档"]').count(),0);
  await filter.fill('丙');
  await page.getByText('没有匹配的文档').waitFor();
  await filter.press('Escape');
  await page.locator('button[title="甲文档"]').waitFor();
  await body.focus();
  await page.keyboard.press('Control+f');
  const panel = page.getByRole('search',{name:'文档查找和替换'});
  const find = panel.getByLabel('查找正文');
  const count = panel.getByRole('status');
  await find.fill('.');
  assert.equal(await count.innerText(),'1/2');
  await find.fill('rag');
  assert.equal(await count.innerText(),'1/3');
  assert.equal(await body.locator('span').filter({hasText:/^rag$/i}).count(),3);
  await find.press('Shift+Enter');
  assert.equal(await count.innerText(),'3/3');
  await find.press('Enter');
  assert.equal(await count.innerText(),'1/3');
  await page.keyboard.press('Control+h');
  const replace = panel.getByLabel('替换为');
  await replace.fill('文档');
  await panel.getByRole('button',{name:'替换',exact:true}).click();
  assert.equal(await count.innerText(),'1/2');
  await replace.fill('知识');
  await panel.getByText('全部替换').click();
  assert.equal(await count.innerText(),'0/0');
  await page.keyboard.press('Escape');
  await panel.waitFor({state:'hidden'});
  await body.getByText('文档.知识 知识.测试').waitFor();
  await page.getByText('已保存',{exact:true}).waitFor();
  await page.reload();
  await body.getByText('文档.知识 知识.测试').waitFor();
  await body.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+ArrowRight');
  await page.keyboard.press('Control+b');
  await page.keyboard.press('ArrowRight');
  await body.locator('strong').filter({hasText:'文'}).waitFor();
  await page.keyboard.press('Control+h');
  await find.fill('文档.');
  assert.equal(await count.innerText(),'1/1');
  await replace.fill('正文.');
  await panel.getByRole('button',{name:'替换',exact:true}).click();
  await body.locator('strong').filter({hasText:'正文.'}).waitFor();
  await find.fill('.');
  await replace.fill('');
  await panel.getByText('全部替换').click();
  assert.equal(await body.innerText(),'正文知识 知识测试');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Shift+f');
  const globalSearch = page.getByRole('textbox',{name:'全局搜索'});
  await globalSearch.fill('rag.');
  const result = page.getByRole('dialog').getByText('乙文档',{exact:true});
  await result.waitFor();
  const [resultTab] = await Promise.all([page.waitForEvent('popup'),result.dblclick()]);
  await resultTab.waitForURL(origin+'/#'+b.id);
  await resultTab.close();
  assert.equal(page.url(),origin+'/#'+a.id);
  await result.click();
  await page.waitForURL(origin+'/#'+b.id);
  await find.waitFor();
  assert.equal(await find.inputValue(),'rag.');
  assert.equal(await count.innerText(),'1/2');
  await page.keyboard.press('Escape');
  const first = page.locator('button[title="甲文档"]');
  for (const click of [()=>first.dblclick(),()=>first.click({modifiers:['Control']})]) {
    const [tab] = await Promise.all([page.waitForEvent('popup'),click()]);
    await tab.waitForURL(origin+'/#'+a.id);
    await tab.close();
    assert.equal(page.url(),origin+'/#'+b.id);
  }
  const md = await stores.notes.createNote({
    ownerId: ids[0], title: 'Markdown 查找', content: 'ragdoc:markdown:1\n# alpha\nALPHA', createdAt: new Date(),
  });
  await page.goto(origin + '/?test=find#' + md.id);
  await page.getByLabel('Markdown 源码').waitFor();
  await page.getByText('预览', { exact: true }).click();
  await page.keyboard.press('Control+h');
  await find.fill('alpha');
  assert.equal(await count.innerText(), '1/2');
  await replace.fill('beta');
  await panel.getByText('全部替换').click();
  assert.equal(await page.getByLabel('Markdown 源码').textContent(), '# betabeta');
  await page.keyboard.press('Escape');
  await page.getByText('已保存', { exact: true }).first().waitFor();

  const board = await stores.notes.createNote({
    ownerId: ids[0], title: '画板查找', content: 'ragdoc:canvas:1', createdAt: new Date(),
  });
  await page.goto(origin + '/?test=board#' + board.id);
  await page.locator('canvas[aria-label="协作画板"]').waitFor();
  await page.keyboard.press('Control+f');
  const boardFind = page.getByRole('search', { name: '画板查找' });
  await boardFind.getByLabel('查找画板文字').fill('未匹配');
  assert.equal(await boardFind.getByRole('status').innerText(), '0/0');
  await page.keyboard.press('Escape');
  await boardFind.waitFor({state: 'hidden'});

  const space = await server.request('/api/spaces', {method:'POST',headers,body:{op:'create',name:'搜索空间'}});
  const spaceId = (await space.json()).id;
  const other = await stores.notes.createNote({ownerId:ids[0],spaceId,title:'共享测试',content:'跨空间关键词',createdAt:new Date()});
  await stores.notes.createNote({
    ownerId: ids[0], title: '早期笔记', content: '关键词',
    createdAt: new Date(Date.now() - 10 * 86400000),
  });
  const star = await server.request('/api/favorites', {method:'POST', headers, body:{id:other.id,starred:true}});
  assert.equal(star.status, 200);
  await page.reload();
  await page.locator('canvas[aria-label="协作画板"]').waitFor();
  await page.route('**/api/note-search', route => route.abort(), {times:1});
  await page.keyboard.press('Control+Shift+f');
  await globalSearch.fill('关键词');
  const dialog = page.getByRole('dialog');
  await dialog.getByText('搜索失败，点击重试').click();
  const old = dialog.getByText('早期笔记', {exact:true});
  const team = dialog.getByText('共享测试', {exact:true});
  await old.waitFor();
  await team.waitFor();
  await dialog.getByLabel('搜索空间').selectOption('personal');
  await old.waitFor();
  assert.equal(await team.count(), 0);
  await dialog.getByLabel('修改时间').selectOption('7');
  await dialog.getByText('当前筛选条件下没有匹配的文档').waitFor();
  await dialog.getByLabel('修改时间').selectOption('30');
  await old.waitFor();
  await dialog.getByLabel('仅收藏').check();
  await dialog.getByText('当前筛选条件下没有匹配的文档').waitFor();
  await dialog.getByLabel('搜索空间').selectOption(spaceId);
  await team.waitFor();
  await page.setViewportSize({width:375, height:812});
  if (process.env.PREVIEW_DIR) await page.screenshot({path: process.env.PREVIEW_DIR+'/search-filters.png'});
  await page.waitForFunction(() => {
    const el = document.querySelector('[role="dialog"]');
    return el && el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().right <= innerWidth;
  });
  await page.setViewportSize({width:1280, height:800});
  await dialog.getByLabel('重置筛选').click();
  await old.waitFor();
  await dialog.getByLabel('仅收藏').check();
  await team.waitFor();
  assert.equal(await old.count(), 0);
  await globalSearch.press('Enter');
  await page.waitForURL(origin+'/?space='+spaceId+'#'+other.id);
  await find.waitFor();
  assert.equal(await find.inputValue(),'关键词');
  await page.waitForFunction(() => document.querySelector('[aria-label="查找正文"]')?.value === '关键词');
  const search = async body => (await server.request('/api/note-search', {method:'POST', headers, body})).json();
  const pages = {query:'const x = a[0]', spaceId:null, days:1};
  for (let i = 0; i < 31; i++) {
    await stores.notes.createNote({ownerId:ids[0], title:'代码 ' + i, content:pages.query, createdAt:new Date()});
  }
  const firstPage = await search(pages);
  assert.equal(firstPage.hits.length, 30);
  assert(firstPage.cursor);
  const nextPage = await search({...pages, cursor:firstPage.cursor});
  assert.equal(nextPage.hits.length, 1);
  assert.equal(new Set([...firstPage.hits, ...nextPage.hits].map(hit => hit.id)).size, 31);
  await register();
  await stores.mysql.execute('UPDATE publications SET published=1,visible=1 WHERE node_id=?', [other.id]);
  await stores.mysql.execute("INSERT INTO note_shares VALUES (?,?,'reader')", [other.id, ids[1]]);
  const shared = await search({query:'关键词',spaceId:null});
  assert.equal(shared.hits.length, 1);
  assert.equal(shared.hits[0].space, null);
  assert.equal(shared.hits[0].spaceId, null);
  const references = await (await server.request('/api/notes?references=1')).json();
  assert.equal(references.notes.find(n => n.id === other.id).space, null);
  const detail = await (await server.request('/api/notes/'+other.id)).json();
  assert.equal(detail.note.spaceId, null);
  assert.equal((await (await server.request('/api/notes?space='+spaceId)).json()).notes.length, 0);
  assert.deepEqual((await search({query:'关键词',spaceId})).hits, []);
  assert.deepEqual((await search({query:'关键词',favoritesOnly:true})).hits, []);
  await stores.mysql.execute('DELETE FROM note_shares WHERE note_id=? AND user_id=?', [other.id, ids[1]]);
  assert.deepEqual((await search({query:'关键词'})).hits, []);
  const denied = await server.request('/api/note-search',{method:'POST',headers,body:{query:'rag.'}});
  assert.deepEqual((await denied.json()).hits,[]);
  assert.deepEqual(errors,[]);
  console.log('Find, replace, persisted content and sidebar search OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
