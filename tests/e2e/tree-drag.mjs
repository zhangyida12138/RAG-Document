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
const origin = 'http://127.0.0.1:5198';
const server = await createTestServer({ stores, config: { allowedOrigins: [origin] } });
process.env.RAGDOC_SERVER_ORIGIN = server.baseUrl;
const vite = await createServer({ root: 'apps/web', server: { host: '127.0.0.1', port: 5198 } });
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
  await page.goto(origin+'/login');
  for (const name of ['微信登录','飞书登录']) {
    const btn = page.getByRole('button',{ name });
    await btn.locator('img').evaluate(async img => img.decode());
    assert.equal(await btn.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    assert.ok(await btn.locator('img').evaluate(img => {
      const ctx = document.createElement('canvas').getContext('2d');
      ctx.drawImage(img, 0, 0, 32, 32);
      const data = ctx.getImageData(0, 0, 32, 32).data;
      return data[3] === 0 && data.filter((v,i) => i%4 === 3 && v > 100).length > 100;
    }));
  }
  await page.context().addCookies(server.jar.header().split('; ').map(pair => {
    const [name,value] = pair.split('=');
    return { name, value, url: origin };
  }));

  await page.goto(origin+'/#'+a.id);
  const row = note => page.locator('button[draggable="true"][title="'+note.title+'"]');
  async function drag(source, target, fraction, parentId, index) {
    await row(target).waitFor();
    const box = await row(target).boundingBox();
    const saved = page.waitForResponse(r => r.url().endsWith('/'+source.id+'/tree'));
    await row(source).dragTo(row(target), { targetPosition: {x:box.width-12,y:box.height*fraction} });
    const result = await saved;
    assert.deepEqual(result.request().postDataJSON(), {parentId,index});
    assert.ok(result.ok());
    await page.reload();
    await row(source).waitFor();
    const s = await row(source).boundingBox();
    const t = await row(target).boundingBox();
    assert.equal(s.x > t.x, parentId !== null);
    assert.equal(s.y < t.y, fraction < 0.35);
  }
  await drag(b,a,0.1,null,0);
  await drag(b,a,0.9,null,1);
  await drag(b,a,0.5,a.id,0);
  await drag(b,a,0.1,null,0);
  console.log('Tree drag and transparent login logos OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
