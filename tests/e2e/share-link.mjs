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
let now = Date.now();
const server = await createTestServer({ stores, config: { now:()=>now, allowedOrigins: [origin] } });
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
  const a = await actor('作者'), b = await actor('读者'), e = await actor('编辑');
  const note = await stores.notes.createNote({ownerId:ids[0],title:'原文章',content:'原文正文',createdAt:new Date()});
  await db.execute('UPDATE publications SET published=1 WHERE node_id=?',[note.id]);
  await db.execute("INSERT INTO note_shares VALUES (?,?,'editor')",[note.id,ids[2]]);
  await a.goto(origin+'/#'+note.id);
  await a.getByLabel('更多操作',{exact:true}).click();
  await a.getByRole('menuitem',{name:'复制链接'}).click();
  const issued = a.waitForResponse(res=>res.url()===origin+'/api/share');
  await a.getByRole('button',{name:'确认复制'}).click();
  const {url,token,expiresInSeconds} = await (await issued).json();
  assert.equal(expiresInSeconds,600);
  assert.equal(url,origin+'/share/'+token);
  const body = p=>p.getByRole('textbox',{name:'文档正文'});
  async function original(p,editable) {
    await p.waitForURL(origin+'/#'+note.id);
    await body(p).getByText('原文正文').waitFor();
    assert.equal(await body(p).getAttribute('contenteditable'),String(editable));
  }
  await b.goto(url);
  await original(b,false);
  await b.goto(url);
  await original(b,false);
  const entry = b.locator('[title="原文章"]');
  await entry.waitFor();
  assert.ok(!(await entry.locator('..').innerText()).trim().endsWith('0'));
  async function organize(name) {
    await entry.click({button:'right'});
    await b.getByRole('menuitem',{name,exact:true}).click();
  }
  await organize('置顶');
  await b.getByLabel('已置顶').waitFor();
  await organize('取消置顶');
  await b.getByLabel('已置顶').waitFor({state:'hidden'});
  await organize('从列表移除');
  await entry.waitFor({state:'hidden'});
  await a.reload();
  await a.locator('[title="原文章"]').waitFor();
  await b.goto(origin+'/library#archived');
  await b.getByLabel('管理 · 原文章').click();
  assert.equal(await b.getByRole('menuitem',{name:'重命名'}).count(),0);
  await b.getByRole('menuitem',{name:'恢复到列表'}).click();
  await b.getByLabel('管理 · 原文章').waitFor({state:'hidden'});
  await b.goto(origin+'/#'+note.id);
  await original(b,false);
  await entry.waitFor();
  await e.goto(url);
  await original(e,true);
  const loggedOut = await browser.newPage();
  loggedOut.setDefaultTimeout(10000);
  await register();
  const [[user]] = await db.execute('SELECT email FROM users WHERE id=?',[ids.at(-1)]);
  await loggedOut.goto(url);
  await loggedOut.fill('[name=email]',user.email);
  await loggedOut.fill('[name=password]',TEST_PASSWORD);
  await loggedOut.click('button[type=submit]');
  await original(loggedOut,false);
  const spaceId = randomUUID();
  await db.execute('INSERT INTO spaces VALUES (?,?,?)',[spaceId,ids[0],'分享空间']);
  const article = async title => {
    const item = await stores.notes.createNote({ownerId:ids[0],spaceId,title,content:title,createdAt:new Date()});
    await db.execute('UPDATE publications SET published=1 WHERE node_id=?',[item.id]);
    return item;
  };
  const one = await article('指定文章'), two = await article('其他文章');
  await a.goto(origin+'/?space='+spaceId+'#'+one.id);
  await body(a).getByText('指定文章').waitFor();
  await a.getByLabel('更多操作',{exact:true}).click();
  await a.getByRole('menuitem',{name:'复制链接'}).click();
  const teamIssued = a.waitForResponse(res=>res.url()===origin+'/api/share');
  await a.getByRole('button',{name:'确认复制'}).click();
  const teamLink = await (await teamIssued).json();
  await b.goto(teamLink.url);
  await b.waitForURL(origin+'/#'+one.id);
  await body(b).getByText('指定文章').waitFor();
  assert.equal(await body(b).getAttribute('contenteditable'),'false');
  assert.equal((await b.request.get(origin+'/api/notes/'+two.id)).status(),404);
  assert.equal((await (await b.request.get(origin+'/api/spaces')).json()).spaces.length,0);
  await a.goto(teamLink.url);
  await a.waitForURL(origin+'/?space='+spaceId+'#'+one.id);
  await body(a).getByText('指定文章').waitFor();
  await register();
  now += 601000;
  assert.equal((await server.request('/api/share/'+token,{method:'POST',headers,body:{}})).status,404);
  assert.equal((await server.request('/api/notes/'+note.id)).status,404);
  await b.reload();
  await body(b).getByText('指定文章').waitFor();
  await b.goto(origin+'/#'+note.id);
  await original(b,false);
  const [grants]=await db.execute('SELECT access_role FROM note_shares WHERE note_id=?',[note.id]);
  assert.deepEqual(grants.map(g=>g.access_role).sort(),['editor','reader','reader']);
  assert.deepEqual(errors,[]);
  console.log('Share link login, workspace, permanent grants, editor and expiry OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
