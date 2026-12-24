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
  const note = await stores.notes.createNote({
    ownerId: ids[0], title: '回溯', content: '原文', createdAt: new Date(),
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000);
  await page.context().addCookies(server.jar.header().split('; ').map(pair => {
    const [name,value] = pair.split('=');
    return { name, value, url: origin };
  }));


  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/#' + note.id);
  const body = page.getByRole('textbox', { name: '文档正文' });
  const history = page.getByRole('button', { name: '修改历史', exact: true });
  const dialog = page.getByRole('dialog', { name: '修改历史' });
  const saved = page.getByText('已保存', {exact:true}).first();
  async function restore(count, text) {
    await history.click();
    const row = dialog.getByRole('button', { name: new RegExp('回退 ' + count + ' 步') });
    await row.waitFor();
    assert.ok(await row.isEnabled(), (await dialog.innerText()).slice(0,250));
    await row.click();
    await dialog.getByText(text, {exact:true}).waitFor();
    await dialog.getByRole('button',{name:'确认恢复'}).click();
    await dialog.waitFor({state:'hidden'});
    await saved.waitFor();
  }
  await body.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('a'.repeat(105));
  await saved.waitFor();
  await page.reload();
  await body.getByText('原文'+'a'.repeat(105),{exact:true}).waitFor();
  await history.click();
  await dialog.getByText(/回退 1 步/).waitFor();
  assert.equal(await dialog.getByText(/回退 .* 步/).count(),1);
  await page.keyboard.press('Escape');
  await restore(1,'原文');
  await page.reload();
  await body.getByText('原文',{exact:true}).waitFor();
  await restore(1, '原文'+'a'.repeat(105));
  await body.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('first');
  await page.keyboard.press('Enter');
  await page.keyboard.type('second');
  await page.waitForTimeout(700);
  await page.keyboard.type('more');
  await page.keyboard.press('Control+z');
  assert.equal(await body.textContent(),'原文'+'a'.repeat(105)+'first');
  await page.keyboard.press('Control+z');
  assert.equal(await body.textContent(),'原文'+'a'.repeat(105));
  await page.keyboard.press('Control+Shift+z');
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await body.textContent(),'原文'+'a'.repeat(105)+'firstsecondmore');
  for (let i = 0; i < 102; i++) {
    await page.keyboard.press('Enter');
    await page.keyboard.insertText('段落' + i);
  }
  await saved.waitFor();
  await history.click();
  await dialog.getByText(/回退 100 步/).waitFor();
  assert.equal(await dialog.getByText(/回退 .* 步/).count(), 100);
  await page.keyboard.press('Escape');
  const md = await stores.notes.createNote({
    ownerId: ids[0], title: 'Markdown 历史', content: 'ragdoc:markdown:1\n# 标题', createdAt: new Date(),
  });
  await page.goto(origin+'/?test=md#'+md.id);
  const source = page.getByLabel('Markdown 源码');
  await source.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('内容');
  await saved.waitFor();
  await page.reload();
  await source.getByText('# 标题内容').waitFor();
  await restore(1,'# 标题');
  assert.equal(await source.textContent(),'# 标题');
  await page.context().setOffline(true);
  await source.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('离线输入');
  await history.click();
  await dialog.getByRole('button', { name: /回退 1 步/ }).click();
  await dialog.getByText('# 标题', { exact: true }).waitFor();
  await dialog.getByRole('button', {name:'确认恢复'}).click();
  await dialog.waitFor({state:'hidden'});
  assert.equal(await source.textContent(), '# 标题');
  await page.context().setOffline(false);
  await saved.waitFor();

  // 第二个浏览器上下文没有第一端的 IndexedDB。
  const peer = await browser.newPage();
  await peer.context().addCookies(await page.context().cookies());
  await peer.goto(page.url());
  const other = peer.getByLabel('Markdown 源码');
  await other.waitFor();
  await peer.getByRole('button',{name:'修改历史'}).click();
  await peer.getByText('暂无本地修改记录').waitFor();
  await peer.keyboard.press('Escape');
  await history.click();
  await dialog.getByRole('button', {name:/回退 1 步/}).click();
  await dialog.getByRole('button',{name:'确认恢复'}).waitFor();
  await other.click();
  await peer.keyboard.press('Control+End');
  await peer.keyboard.insertText('另一端');
  await source.getByText(/另一端/).waitFor();
  await dialog.getByRole('button',{name:'确认恢复'}).click();
  await dialog.getByText(/正文已经变化/).waitFor();
  assert.ok((await source.textContent()).includes('另一端'));
  await page.keyboard.press('Escape');
  await source.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('local');
  await other.getByText(/local/).waitFor();
  await peer.keyboard.press('Control+End');
  await peer.keyboard.insertText('协作内容');
  await source.getByText(/协作内容/).waitFor();
  await page.keyboard.press('Control+z');
  assert.equal(await source.textContent(), '# 标题另一端协作内容');
  await other.getByText('# 标题另一端协作内容', {exact:true}).waitFor();
  await peer.close();
  assert.deepEqual(errors, []);
  console.log('Offline edit history, 100-operation limit, reload, rollback and Markdown OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
