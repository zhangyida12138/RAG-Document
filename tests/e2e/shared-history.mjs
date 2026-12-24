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
    page.on('pageerror', e => errors.push(e.message));
    await page.context().addCookies(server.jar.header().split('; ').map(pair => {
      const [name,value] = pair.split('=');
      return { name, value, url: origin };
    }));
    return page;
  }
  const a = await actor('甲作者'), b = await actor('乙编辑'), r = await actor('丙读者');
  const note = await stores.notes.createNote({ownerId:ids[0],title:'协作历史',content:'开头',createdAt:new Date()});
  const path = '/api/notes/'+note.id+'/versions';
  await db.execute('UPDATE publications SET published=1 WHERE node_id=?',[note.id]);
  await db.execute("INSERT INTO note_shares VALUES (?,?,'editor'),(?,?,'reader')",[note.id,ids[1],note.id,ids[2]]);
  const body = p => p.getByRole('textbox',{name:'文档正文'});
  const expectBody = (p, text) => p.waitForFunction(expected => {
    const copy = document.querySelector('[aria-label="文档正文"]')?.cloneNode(true);
    copy?.querySelectorAll('.ProseMirror-yjs-cursor').forEach(el => el.remove());
    return copy?.textContent === expected;
  }, text);
  const button = (p,name) => p.getByRole('button',{name,exact:true});
  const append = async (p,text) => {
    await body(p).click();
    await p.keyboard.press('Control+End');
    await p.keyboard.insertText(text);
    await p.getByText('已保存',{exact:true}).first().waitFor();
  };
  for (const p of [a,b,r]) {
    await p.goto(origin+'/#'+note.id);
    await body(p).getByText('开头').waitFor();
  }
  await append(a,'甲');
  await body(b).getByText(/甲/).waitFor();
  await append(b,'乙');
  await body(r).getByText(/乙/).waitFor();
  await button(r,'修改历史').click();
  await r.getByRole('button',{name:/V2.*乙编辑/}).click();
  await r.locator('ins').getByText('乙',{exact:true}).waitFor();
  assert.equal(await button(r,'恢复到修改前').count(),0);
  const pair = await (await server.request(path+'?seq=2')).json();
  const restore = {seq:2,side:'before',revision:pair.revision};
  assert.equal((await server.request(path,{method:'POST',headers,body:restore})).status,403);
  await button(a,'修改历史').click();
  await a.getByText('协作版本',{exact:true}).click();
  await a.getByRole('button',{name:/V2.*乙编辑/}).waitFor();
  await a.getByLabel('修改人',{exact:true}).first().click();
  await a.getByRole('option',{name:'乙编辑'}).click();
  assert.equal(await a.getByRole('button',{name:/V1.*甲作者/}).count(),0);
  await a.getByRole('button',{name:/V2.*乙编辑/}).click();
  await button(a,'恢复到修改前').click();
  await append(b,'丙');
  await button(a,'确认恢复').click();
  await a.getByText(/正文已更新/).waitFor();
  await button(a,'重新加载').click();
  await button(a,'恢复到修改前').click();
  await button(a,'确认恢复').click();
  await expectBody(b,'开头甲');
  await r.keyboard.press('Escape');
  await expectBody(r,'开头甲');
  const entries = (await (await server.request(path)).json()).entries;
  assert.equal(entries[0].restoredFrom,1);
  assert.equal(entries[0].seq,4);
  await button(b,'修改历史').click();
  await b.getByText('协作版本',{exact:true}).click();
  await b.getByRole('button',{name:/V4.*恢复自 V1/}).click();
  await button(b,'恢复到修改前').click();
  await button(b,'确认恢复').click();
  await expectBody(a,'开头甲乙丙');
  await a.reload();
  await expectBody(a,'开头甲乙丙');
  await register();
  assert.equal((await server.request(path)).status,404);
  assert.equal((await server.request(path+'?seq=2')).status,404);
  assert.deepEqual(errors, []);
  console.log('Shared history, filtering, reader restrictions, conflicts, restore and re-restore OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
