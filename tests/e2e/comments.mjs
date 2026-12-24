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
  const db = stores.mysql;
  const errors = [];
  async function actor(name) {
    await register();
    await db.execute('UPDATE users SET display_name=? WHERE id=?', [name, ids.at(-1)]);
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', e => { console.log(e.message.slice(0,300)); errors.push(e.message); });
    await page.context().addCookies(server.jar.header().split('; ').map(pair => {
      const [name,value] = pair.split('=');
      return { name, value, url: origin };
    }));
    return page;
  }
  const a = await actor('甲作者'), b = await actor('乙编辑'), r = await actor('丙读者');
  const note = await stores.notes.createNote({ownerId:ids[0],title:'文章批注',content:'第一段\n第二段',createdAt:new Date()});
  const path = '/api/notes/'+note.id+'/comments';
  await db.execute('UPDATE publications SET published=1 WHERE node_id=?',[note.id]);
  await db.execute("INSERT INTO note_shares VALUES (?,?,'editor'),(?,?,'reader')",[note.id,ids[1],note.id,ids[2]]);
  const body = p => p.getByRole('textbox',{name:'文档正文'});
  const button = (p,name) => p.getByRole('button',{name,exact:true});
  const comment = async (p,text) => {
    await p.getByLabel('批注内容').fill(text);
    await button(p,'发表批注').click();
    await p.getByRole('dialog').getByText(text,{exact:true}).waitFor();
  };
  for (const p of [a,b,r]) {
    await p.goto(origin+'/#'+note.id);
    await body(p).getByText('第二段').waitFor({timeout:6000}).catch(async e=>{ console.log((await p.locator('body').innerText()).slice(0,300)); throw e });
  }
  await button(b,'批注').click();
  await body(a).getByText('第二段').click();
  await button(a,'批注').click();
  await a.getByText('当前块',{exact:true}).click();
  await comment(a,'检查第二段');
  await b.getByText('检查第二段').waitFor();
  const list = async () => (await (await server.request(path)).json()).items;
  const [root] = await list();
  assert.equal(root.excerpt,'第二段');
  assert.equal(root.blockId,await body(r).getByText('第二段').getAttribute('data-block-id'));
  assert.equal((await server.request(path,{method:'POST',headers,body:{thread:root.id,resolved:true}})).status,403);
  await button(r,'批注').click();
  await button(r,'回复').click();
  await r.getByLabel('批注内容').fill('已核对');
  await button(r,'发送回复').click();
  await b.getByText('已核对').waitFor();
  await button(b,'解决').click();
  await b.getByText('暂无未解决的批注').waitFor();
  await button(a,'查看已解决').click();
  await button(a,'重新打开').click();
  await r.getByText('检查第二段').waitFor();
  await comment(r,'文章总体意见');
  await b.getByRole('dialog').getByText('文章总体意见').waitFor();
  await button(b,'定位原文').click();
  await b.reload();
  await button(b,'批注').click();
  await b.getByText('已核对').waitFor();
  assert.equal((await list()).length,3);
  await a.keyboard.press('Escape');
  await body(a).getByText('第二段').hover();
  await button(a,'拖动内容块').click();
  await a.getByRole('menuitem',{name:'上移'}).click();
  await a.waitForFunction(id => document.querySelector('.tiptap p')?.dataset.blockId === id,root.blockId);
  await body(a).getByText('第二段').hover();
  await button(a,'拖动内容块').click();
  await a.getByRole('menuitem',{name:'批注内容块'}).click();
  await a.getByText('检查第二段',{exact:true}).waitFor();
  await a.keyboard.press('Escape');
  await body(a).getByText('第二段').click();
  await a.keyboard.press('Control+a');
  await a.keyboard.press('Backspace');
  await b.getByText('原内容块已删除').waitFor();
  const md = await stores.notes.createNote({ownerId:ids[0],title:'源码批注',content:'ragdoc:markdown:1\n# 一\n段落二',createdAt:new Date()});
  await a.goto(origin+'/?test=markdown#'+md.id);
  await a.getByLabel('Markdown 源码').getByText('段落二').click();
  await button(a,'批注').click();
  await a.getByText('当前块',{exact:true}).click();
  await comment(a,'源码段落意见');
  await a.reload();
  await button(a,'批注').click();
  await a.getByText('源码段落意见').waitFor();
  await button(a,'定位原文').click();
  await register();
  assert.equal((await server.request(path)).status,404);
  assert.equal((await server.request(path,{method:'POST',headers,body:{body:'禁止'}})).status,404);
  assert.deepEqual(errors, []);
  console.log('Article and block comments, replies, live refresh, resolve/reopen and permissions OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
