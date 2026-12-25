import * as Y from 'yjs';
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
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000);
  await page.context().addCookies(server.jar.header().split('; ').map(pair => {
    const [name,value] = pair.split('=');
    return { name, value, url: origin };
  }));

  const space = await server.request('/api/spaces', {method:'POST', headers, body:{op:'create',name:'跨空间引用'}});
  const spaceId = (await space.json()).id;
  assert.ok(spaceId);
  const board = await stores.notes.createNote({ownerId:ids[0], spaceId, title:'绘图测试',content:'ragdoc:canvas:1',createdAt:new Date()});
  const y = new Y.Doc();
  const id = randomUUID();
  y.getMap('shapes').set(id,{id,tool:'矩形',x:0,y:0,w:160,h:80,text:'图形',color:'#2467cc',points:[]});
  await stores.mysql.execute('INSERT INTO note_states(note_id,snapshot,revision) VALUES(?,?,1)',[board.id,Buffer.from(Y.encodeStateAsUpdate(y))]);
  y.destroy();
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.goto(origin+'/#'+a.id);
  const body = page.locator('.tiptap');
  const links = body.getByRole('link');
  async function insert(name,mode) {
    await body.focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await page.keyboard.type('/reference');
    await page.getByRole('option',{name:'引用页面'}).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByPlaceholder('搜索标题或空间').fill(name);
    await page.getByRole('option',{name:new RegExp(name)}).click();
    await dialog.getByText(mode,{exact:true}).click();
    await dialog.getByRole('button',{name:'插入引用'}).click();
    await dialog.waitFor({state:'hidden'});
  }
  await insert(b.title,'标题');
  await links.getByText(b.title).waitFor();
  const [opened]=await Promise.all([page.waitForEvent('popup'),links.first().click({modifiers:['Control']})]);
  await opened.waitForURL(origin+'/#'+b.id);
  await opened.close();
  async function switchTo(mode) {
    await page.getByLabel('更改引用展示方式').first().click();
    await page.getByRole('menuitem',{name:mode}).click();
  }
  await switchTo('URL');
  await links.getByText(origin+'/#'+b.id).waitFor();
  await switchTo('缩略图');
  await links.getByText('保留正文').waitFor();
  await insert(board.title,'缩略图');
  const canvas=body.locator('canvas');
  await canvas.waitFor();
  await page.waitForFunction(()=>document.querySelector('.tiptap canvas')?.getContext('2d').getImageData(0,0,300,148).data.some(x=>x));
  const [openedBoard]=await Promise.all([page.waitForEvent('popup'),links.filter({hasText:board.title}).dblclick()]);
  await openedBoard.waitForURL(origin+'/?space='+spaceId+'#'+board.id);
  await openedBoard.locator('canvas[aria-label="协作画板"]').waitFor();
  await openedBoard.close();
  await page.getByText('已保存',{exact:true}).waitFor();
  await page.reload();
  await body.locator('canvas').waitFor();
  await links.nth(1).waitFor();
  assert.equal(await links.count(),2);
  await body.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Shift+End');
  await page.getByRole('button',{name:'引用页面',exact:true}).click();
  await page.getByPlaceholder('搜索标题或空间').fill('跨空间引用');
  await page.getByRole('option',{name:/绘图测试/}).click();
  await page.getByRole('dialog').getByText('URL',{exact:true}).click();
  await page.getByRole('button',{name:'插入引用'}).click();
  await links.getByText(origin+'/?space='+spaceId+'#'+board.id).waitFor();
  assert.ok((await body.locator('p').first().innerText()).startsWith('保留正文'));
  const external = 'https://example.org/guide?q=1#intro';
  const image = 'https://example.org/cover.png';
  await page.route('**/api/link-preview', route => route.fulfill({json:{title:'网页示例',image}}));
  await page.route(image, route => route.fulfill({path:'apps/web/src/features/auth/wechat.png'}));
  await page.context().route(external.split('#')[0], route => route.fulfill({body:'ok'}));
  async function paste(text) {
    await body.focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Enter');
    await body.evaluate((el, value) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain',value);
      el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
    },text);
  }
  await paste(origin+'/#'+b.id);
  await links.last().getByText(b.title,{exact:true}).waitFor();
  await paste(external);
  await links.last().getByText('网页示例').waitFor();
  const [web]=await Promise.all([page.waitForEvent('popup'),links.last().dblclick()]);
  await web.waitForURL(external);
  await web.close();
  await page.getByLabel('更改引用展示方式').last().click();
  await page.getByRole('menuitem',{name:'缩略图'}).click();
  await links.last().locator('img').waitFor();
  await body.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/reference');
  await page.getByRole('option',{name:'引用页面'}).click();
  await page.getByPlaceholder('搜索标题或空间').evaluate((el, value) => {
    el.focus();
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    el.dispatchEvent(new ClipboardEvent('paste',{clipboardData,bubbles:true,cancelable:true}));
  },external);
  assert.equal(await page.getByLabel('链接地址').inputValue(),external);
  await page.getByRole('dialog').getByText('URL',{exact:true}).click();
  await page.getByRole('button',{name:'插入引用'}).click();
  await links.last().getByText(external).waitFor();
  await page.getByText('已保存',{exact:true}).waitFor();
  await page.reload();
  await links.last().getByText(external).waitFor();
  await links.filter({hasText:'网页示例'}).locator('img').waitFor();
  assert.equal(await links.count(),6);
  await page.getByLabel('更改引用展示方式').last().click();
  await page.getByRole('menuitem',{name:'转为纯文本网址'}).click();
  const plain = body.locator('[data-plain-url]');
  await plain.filter({hasText:external}).waitFor();
  await body.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  const raw = 'https://example.org/plain?q=abc#part';
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await body.evaluate((el, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', value);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles:true, cancelable:true }));
  }, raw);
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  assert.deepEqual(await plain.allTextContents(), [external, raw]);
  assert.equal(await body.locator('a').filter({hasText:raw}).count(),0);
  await page.keyboard.type('/reference');
  await page.getByRole('option',{name:'引用页面'}).click();
  const literal = origin+'/#'+b.id;
  await page.getByLabel('链接地址').fill(literal);
  await page.getByRole('dialog').getByText('纯文本',{exact:true}).click();
  await page.getByRole('button',{name:'插入纯文本'}).click();
  await plain.nth(2).waitFor();
  await page.getByText('已保存',{exact:true}).waitFor();
  await page.reload();
  await plain.nth(2).waitFor();
  assert.deepEqual(await plain.allTextContents(), [external, raw, literal]);
  assert.equal(await links.count(),5);
  await page.goto(origin+'/#'+b.id);
  const comments = page.getByRole('region',{name:'评论区'});
  await comments.scrollIntoViewIfNeeded();
  const articles = page.getByRole('region',{name:'谁引用了这篇文章'});
  await articles.getByRole('link').filter({hasText:a.title}).waitFor();
  await articles.getByText(/2 处引用/).waitFor();
  assert((await articles.boundingBox()).y < (await comments.boundingBox()).y);
  await page.setViewportSize({width:375,height:812});
  await articles.scrollIntoViewIfNeeded();
  assert(await articles.evaluate(el => el.scrollWidth <= el.clientWidth));
  if (process.env.PREVIEW_DIR) await page.screenshot({path: process.env.PREVIEW_DIR+'/backlinks.png'});
  await page.setViewportSize({width:1280,height:800});
  const incoming = '/api/notes/' + board.id + '/backlinks';
  await page.goto(origin+'/?space='+spaceId+'#'+board.id);
  const source = page.getByRole('region',{name:'谁引用了这张画板'}).getByRole('link').filter({hasText:a.title});
  await source.getByText(/2 处引用/).waitFor();
  assert.equal(await source.count(),1);
  const [jump] = await Promise.all([page.waitForEvent('popup'),source.click()]);
  await jump.locator('[data-mentioned][data-reference-id="'+board.id+'"]').waitFor();
  assert.equal(jump.url(),origin+'/#'+a.id);
  await jump.close();
  assert.deepEqual(errors,[]);
  await register();
  assert.equal((await server.request(incoming)).status,404);
  const db = stores.mysql;
  await db.execute('UPDATE publications SET published=1,visible=1 WHERE node_id IN (?,?)',[board.id,a.id]);
  await db.execute("INSERT INTO note_shares VALUES (?,?,'reader')",[board.id,ids[1]]);
  const sources = async () => (await (await server.request(incoming)).json()).items;
  assert.deepEqual(await sources(),[]);
  await db.execute("INSERT INTO note_shares VALUES (?,?,'reader')",[a.id,ids[1]]);
  assert.deepEqual((await sources()).map(n=>n.id),[a.id]);
  await db.execute('DELETE FROM note_shares WHERE note_id=? AND user_id=?',[a.id,ids[1]]);
  assert.deepEqual(await sources(),[]);
  await db.execute('DELETE FROM note_shares WHERE note_id=? AND user_id=?',[board.id,ids[1]]);
  for(const target of [b,board]){
    const denied=await server.request('/api/notes/'+target.id+'?reference=thumbnail');
    assert.equal(denied.status,404);
  }
  console.log('Page references OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
