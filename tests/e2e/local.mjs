import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { databaseUrl } from '../../apps/server/src/config.ts';
import { createMysqlStores } from '../../apps/server/src/store/mysql.ts';
import { hashPassword } from '../../apps/server/src/security/password.ts';

const uri = databaseUrl(process.env);
assert(
  !process.env.DATABASE_URL && uri?.startsWith('mysql://ragdoc:') && new URL(uri).hostname === '127.0.0.1',
);
const browser = await chromium.launch({ channel: 'chrome' });
const stores = createMysqlStores(uri);
const users = [];
const preview = process.env.PREVIEW_DIR;
if (preview) await mkdir(preview, { recursive: true });
const errors = [];
const password = randomUUID();
const origin = 'http://localhost:5173';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const text = (page) =>
  body(page).evaluate((node) => {
    const clone = node.cloneNode(true);
    clone.querySelectorAll('.ProseMirror-yjs-cursor').forEach((el) => el.remove());
    return clone.textContent;
  });
const body = (page) => page.locator('.tiptap');
async function login() {
  const user = await stores.users.create({
    email: randomUUID() + '@example.com',
    displayName: '验收' + users.length,
    passwordHash: await hashPassword(password),
  });
  users.push(user);
  const p = await browser.newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  p.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.text().includes('401')) console.log(msg.text().slice(0, 200));
  });
  await p.goto(origin + '/login');
  if (preview && users.length === 1) await p.screenshot({ path: preview + '/login.png' });
  await p.fill('[name=email]', user.email);
  await p.fill('[name=password]', password);
  await p.click('button[type=submit]');
  await button(p, '更多操作').waitFor();
  return p;
}
async function action(p, name) {
  await button(p, '更多操作').click();
  await p.getByRole('menuitem', { name, exact: true }).click();
}
async function member(p, id, role) {
  return p.evaluate(
    async ({ id, email, role }) => {
      const token = document.cookie.match(/rag_csrf=([^;]+)/)[1];
      const res = await fetch('/api/notes/' + id + '/members', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-csrf-token': token },
        body: JSON.stringify({ email, role }),
      });
      return res.status;
    },
    { id, email: users[1].email, role },
  );
}
try {
  const a = await login(),
    b = await login();
  await button(a, '新建').first().click();
  await body(a).waitFor();
  await a.getByLabel('文档标题').fill('团队周记');
  const id = new URL(a.url()).hash.slice(1);
  assert(id);
  await body(a).click();
  await a.keyboard.type('/');
  await a.getByRole('listbox', { name: '块命令' }).waitFor();
  if (preview) await a.screenshot({ path: preview + '/slash.png' });
  await a.keyboard.type('h2');
  await a.getByRole('option', { name: /二级标题/ }).waitFor();
  await a.keyboard.press('Enter');
  await a.keyboard.insertText('有序记录');
  await body(a).locator('h2').waitFor();
  assert.equal(await body(a).locator('h2').innerText(), '有序记录');
  console.log('Slash filter and keyboard OK');
  await a.getByText(/已保存|已同步/).waitFor();
  await a.waitForFunction(() => document.querySelector('.tiptap')?.innerText.includes('有序记录'));
  assert.equal(await member(a, id, 'editor'), 200);
  await b.reload();
  await body(b).waitFor();
  assert((await body(b).innerText()).includes('有序记录'));
  await body(b).click();
  await Promise.all([a.keyboard.insertText('甲'), b.keyboard.insertText('乙')]);
  for (const page of [a, b])
    await page.waitForFunction(() =>
      ['甲', '乙'].every((s) => document.querySelector('.tiptap')?.innerText.includes(s)),
    );
  assert.equal(await text(a), await text(b));
  await b.keyboard.press('ArrowLeft');
  await a.locator('.ProseMirror-yjs-cursor').first().waitFor({ state: 'attached' });
  console.log('Two editors converged, peer cursor visible');
  await a.keyboard.press('End');
  await a.keyboard.press('Enter');
  await a.keyboard.type('/board');
  await a.getByRole('option', { name: /画板/ }).waitFor();
  await a.keyboard.press('Enter');
  const thumb = (page) => page.locator('canvas[aria-label="画板缩略图"]');
  await thumb(a).dblclick();
  const full = a.locator('canvas[aria-label="协作画板"]');
  await full.waitFor();
  await button(a, '矩形').click();
  const area = await full.boundingBox();
  assert(area.height > a.viewportSize().height * 0.65);
  await a.mouse.move(area.x + 45, area.y + 50);
  await a.mouse.down();
  await a.mouse.move(area.x + 305, area.y + 170);
  await a.mouse.up();
  if (preview) await a.screenshot({ path: preview + '/full.png' });
  await a.keyboard.press('Escape');
  await full.waitFor({ state: 'hidden' });
  const hasDrawing = (page) =>
    page.waitForFunction(() => {
      const c = document.querySelector('canvas[aria-label="画板缩略图"]');
      return (
        c &&
        c
          .getContext('2d')
          .getImageData(0, 0, c.width, c.height)
          .data.some((v, i) => i % 4 === 3 && v > 0)
      );
    });
  await Promise.all([hasDrawing(a), hasDrawing(b)]);
  if (preview) await a.screenshot({ path: preview + '/embed.png' });
  console.log('Embedded board fullscreen and live thumbnails OK');
  assert.equal(await member(a, id, 'reader'), 200);
  await b
    .getByText(/权限已变化/)
    .first()
    .waitFor();
  await b.reload();
  await body(b).waitFor();
  assert.equal(await body(b).getAttribute('contenteditable'), 'false');
  await hasDrawing(b);
  await thumb(b).dblclick();
  await b.locator('canvas[aria-label="协作画板"]').waitFor();
  assert.equal(await button(b, '矩形').count(), 0);
  await button(b, '关闭画板').click();
  assert.equal(await member(a, id, 'remove'), 200);
  await b
    .getByText(/权限已变化/)
    .first()
    .waitFor();
  assert.equal(await b.evaluate(async (id) => (await fetch('/api/notes/' + id)).status, id), 404);
  console.log('Downgrade and revocation OK');
  await button(a, '设置').click();
  await a.getByRole('tab', { name: '导入' }).click();
  await a.locator('input[type=file]').setInputFiles({
    name: '产品设计计划.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      '# 协作体验\n\n**重点**：让团队成员在同一份文档中写作、讨论和梳理思路。\n\n## 本周任务\n\n- [x] 整理用户反馈\n- [x] 验证双端同时编辑\n- [ ] 完成移动端体验走查\n\n> 下次设计评审前，请把流程图放进团队画板。',
    ),
  });
  await button(a, '导入为新文档').click();
  await body(a).locator('h1').waitFor();
  assert.equal(await body(a).locator('strong').innerText(), '重点');
  await button(a, '设置').click();
  await button(a, '导出 Markdown').waitFor();
  await a.waitForTimeout(300);
  if (preview) await a.screenshot({ path: preview + '/settings.png' });
  const [download] = await Promise.all([a.waitForEvent('download'), button(a, '导出 Markdown').click()]);
  const md = await (await download.createReadStream()).toArray();
  assert(/-v[0-9]+\.md$/.test(download.suggestedFilename()));
  assert(Buffer.concat(md).toString().includes('**重点**'));
  await a.getByLabel('全选当前知识库').check();
  const [zip] = await Promise.all([a.waitForEvent('download'), button(a, '导出 ZIP').click()]);
  const { unzipSync } = await import('fflate');
  const files = unzipSync(Buffer.concat(await (await zip.createReadStream()).toArray()));
  assert.equal(Object.keys(files).length, 2);
  await a.keyboard.press('Escape');
  await a.getByRole('dialog').waitFor({ state: 'hidden' });
  console.log('Markdown roundtrip and ZIP OK');
  if (preview) {
    await a.evaluate(() =>
      document.querySelectorAll('*').forEach((el) => {
        if (el.scrollTop > 0) el.scrollTop = 0;
      }),
    );
    await a.waitForTimeout(350);
    await a.screenshot({ path: preview + '/editor.png' });
    await a.setViewportSize({ width: 375, height: 812 });
    await a.waitForTimeout(400);
    await a.screenshot({ path: preview + '/mobile.png' });
    await a.setViewportSize({ width: 1280, height: 800 });
    await a.waitForTimeout(350);
  }
  const child = new URL(a.url()).hash.slice(1);
  await stores.notes.moveNote({
    ownerId: users[0].id,
    id: child,
    parentId: id,
    index: 0,
    updatedAt: new Date(),
  });
  await a.reload();
  await button(a, '收起团队周记').click();
  assert.equal(await a.locator('nav [title="产品设计计划"]').count(), 0);
  await a.reload();
  await button(a, '展开团队周记').click();
  await a.locator('nav [title="产品设计计划"]').waitFor();
  await button(a, '收起知识库').click();
  await button(a, '展开知识库').click();
  await button(a, '收起文档侧栏').click();
  await a.reload();
  await button(a, '打开文档侧栏').waitFor();
  await body(a).waitFor();
  await a.waitForTimeout(500);
  if (preview) await a.screenshot({ path: preview + '/focus.png' });
  await button(a, '打开文档侧栏').click();
  console.log('Nested tree and persistent sidebar OK');
  await action(a, '新建画板');
  const canvas = a.locator('canvas');
  await canvas.waitFor();
  await button(a, '矩形').click();
  const boardId = new URL(a.url()).hash.slice(1);
  assert.equal(await member(a, boardId, 'editor'), 200);
  await b.reload();
  await b.locator('canvas').waitFor();
  const rect = await canvas.boundingBox();
  await a.mouse.move(rect.x + 30, rect.y + 50);
  await a.mouse.down();
  await a.mouse.move(rect.x + 140, rect.y + 130);
  await a.mouse.up();
  await a.getByText(/已保存/).waitFor();
  await a.reload();
  await canvas.waitFor();
  await a.waitForFunction(() => {
    const c = document.querySelector('canvas');
    if (!c) return false;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 80 && d[i + 2] > 140 && d[i + 3] > 0) return true;
    return false;
  });
  const pixel = await b.locator('canvas').evaluate((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 80 && d[i + 2] > 140 && d[i + 3] > 0) return true;
    return false;
  });
  assert(pixel);
  console.log('Canvas persistence and peer drawing OK');
  const call = (p, path, payload) =>
    p.evaluate(
      async ({ path, payload }) => {
        const token = document.cookie.match(/rag_csrf=([^;]+)/)[1];
        const res = await fetch('/api/' + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-csrf-token': token },
          body: JSON.stringify(payload),
        });
        return { status: res.status, ...(await res.json()) };
      },
      { path, payload },
    );
  const space = await call(a, 'spaces', { op: 'create', name: '研发文档' });
  assert(space.id);
  const invite = await call(a, 'spaces/' + space.id, { op: 'invite', role: 'editor' });
  assert(invite.code);
  assert.equal((await call(b, 'spaces', { op: 'join', token: invite.code })).id, space.id);
  assert.equal((await call(b, 'spaces', { op: 'join', token: invite.code })).status, 400);
  const team = origin + '/?space=' + space.id;
  await b.goto(team);
  await button(b, '新建').first().click();
  await body(b).waitFor();
  await body(b).click();
  await b.keyboard.insertText('团队笔记');
  await b.getByText(/已保存/).waitFor();
  await a.goto(team);
  await body(a).waitFor();
  assert((await body(a).innerText()).includes('团队笔记'));
  await b.context().setOffline(true);
  await b.keyboard.insertText('断线期间');
  await body(a).click();
  await a.keyboard.insertText('远端');
  await b.context().setOffline(false);
  for (const p of [a, b])
    await p.waitForFunction(
      () => ['断线期间', '远端'].every((s) => document.querySelector('.tiptap')?.innerText.includes(s)),
      null,
      { timeout: 25000 },
    );
  assert.equal(await text(a), await text(b));
  await call(a, 'spaces/' + space.id, { email: users[1].email, role: 'reader' });
  assert.equal((await call(b, 'notes?space=' + space.id, { title: '非法写入' })).status, 404);
  await call(a, 'spaces/' + space.id, { email: users[1].email, role: 'remove' });
  await b
    .getByText(/权限已变化/)
    .first()
    .waitFor();
  console.log('Workspace, invitation and reconnect OK');
  await a.setViewportSize({ width: 390, height: 844 });
  await a.waitForTimeout(500);
  assert(await a.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('Mobile width OK');
  const devices = await a.evaluate(async () => await (await fetch('/api/devices')).json());
  assert(devices.devices.some((d) => d.currentDevice));
  const activeId = new URL(a.url()).hash.slice(1);
  assert.equal((await call(a, 'notes/' + activeId + '/members', { operation: 'archive' })).status, 200);
  const trash = await a.evaluate(async () => await (await fetch('/api/trash')).json());
  assert(trash.notes.some((n) => n.id === activeId));
  assert.equal((await call(a, 'trash', { id: activeId })).status, 200);
  assert.equal((await call(a, 'devices', { id: 'all' })).devices.length, 0);
  assert.equal(await a.evaluate(async () => (await fetch('/api/auth/session')).status), 401);
  console.log('Archive, restore and session revocation OK');
  assert.deepEqual(errors, []);
} catch (err) {
  for (const p of browser.contexts().flatMap((c) => c.pages()))
    console.log((await p.locator('body').innerText()).slice(-350));
  throw err;
} finally {
  await browser.close();
  for (const user of users) {
    await stores.mysql.execute('UPDATE notes SET parent_id=NULL WHERE owner_id=?', [user.id]);
    await stores.mysql.execute('DELETE FROM users WHERE id=?', [user.id]);
  }
  await stores.close();
}
