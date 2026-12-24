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
const email = randomUUID() + '@example.com';
let browser;
try {
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(12000);
  const button = name => page.getByRole('button', { name, exact: true }).first();
  const preview = async name => {
    if (process.env.PREVIEW_DIR) {
      await page.waitForTimeout(350);
      await page.screenshot({ path: process.env.PREVIEW_DIR + '/' + name + '.png' });
    }
  };
  await page.goto(origin + '/login');
  await button('没有账号？创建账号').click();
  await preview('register');
  await page.fill('[name=email]', email);
  await page.fill('[name=password]', TEST_PASSWORD);
  await page.fill('[name=displayName]', '   ');
  await button('注册并登录').click();
  await page.waitForFunction(() => document.activeElement?.getAttribute('name') === 'displayName');
  await page.fill('[name=displayName]', '云舟');
  await button('注册并登录').click();
  await button('设置').waitFor();
  const { user } = await (await page.request.get(origin + '/api/auth/session')).json();
  assert.equal(user.displayName, '云舟');
  await button('新建').click();
  await page.locator('.tiptap').waitFor();
  await page.getByLabel('文档标题').fill('项目笔记');
  await page.locator('#readers [title="云舟"]').first().waitFor();
  await preview('workspace');
  await button('设置').click();
  await page.getByRole('menuitem', { name: '个人资料' }).waitFor();
  await preview('settings');
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 375, height: 812 });
  await page.getByLabel('文档标题').focus();
  await preview('mobile-workspace');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.setViewportSize({ width: 1280, height: 800 });
  await button('全局搜索').click();
  await page.getByText('新建画板', { exact: true }).click();
  await page.locator('canvas[aria-label="协作画板"]').waitFor();
  await preview('board');
  console.log('Registration, profile and workspace OK');
} finally {
  await browser?.close();
  await vite.close();
  await stores.mysql.execute('DELETE FROM users WHERE email=?', [email]);
  await server.close();
}
