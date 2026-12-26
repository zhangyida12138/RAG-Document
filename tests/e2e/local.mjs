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
const origin = process.env.RAGDOC_TEST_PREVIEW === '1' ? 'http://127.0.0.1:5196' : 'http://localhost:5173';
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
  const p = await (await browser.newContext()).newPage();
  p.setDefaultTimeout(10000);
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message, e.stack?.slice(0, 460));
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
  if (name === '新建画板') {
    await button(p, '全局搜索').click();
    await p.getByRole('dialog').getByText(name, { exact: true }).click();
    return;
  }
  await button(p, ['退出登录', '修改密码', '会话与设备'].includes(name) ? '设置' : '更多操作').click();
  if(name==='修改密码'){
    await p.getByRole('menuitem',{name:'账号与安全'}).click();
    return;
  }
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
  await action(a, '退出登录');
  await button(a, '取消').click();
  await button(a, '设置').click();
  await a.getByRole('menuitem', { name: '个人资料' }).click();
  await a.getByLabel('昵称', { exact: true }).fill('协作测试员');
  const chooser = a.waitForEvent('filechooser');
  await button(a, '更换头像').click();
  await (await chooser).setFiles({ name: 'avatar.png', mimeType: 'image/png',
    buffer: await button(a, '更换头像').screenshot() });
  await button(a, '恢复默认头像').waitFor();
  await button(a, '保存资料').click();
  await a.getByText('个人资料已保存').waitFor();
  await a.keyboard.press('Escape');
  const profile = (await (await a.request.get(origin + '/api/auth/session')).json()).user;
  assert.equal(profile.displayName, '协作测试员');
  assert(profile.avatarKey);
  assert.equal((await a.request.get(origin + '/api/auth/avatar?key=' + profile.avatarKey)).status(), 200);
  await button(a, '新建').first().click();
  await body(a).waitFor();
  await a.getByLabel('文档标题').fill('团队周记');
  const firstLineHint = () =>
    body(a).locator('> p').first().evaluate((line) => getComputedStyle(line, '::before').content);
  assert.match(await firstLineHint(), /输入文字或者“\/”打开命令面板/);
  const id = new URL(a.url()).hash.slice(1);
  assert(id);
  await body(a).click();
  await a.keyboard.type('/');
  await a.getByRole('listbox', { name: '块命令' }).waitFor();
  assert.equal(await firstLineHint(), 'none');
  const commands = a.getByRole('listbox', { name: '块命令' });
  await commands.getByRole('option', { name: /正文/ }).waitFor();
  const available = await commands.getByRole('option').count();
  await a.keyboard.type('+');
  await commands.getByRole('option', { name: /删除线/ }).waitFor();
  assert.equal(await commands.getByRole('option').count(), available);
  await a.keyboard.insertText('标题');
  await commands.getByRole('option', { name: /正文/ }).waitFor({ state: 'detached' });
  assert.equal(await commands.getByRole('option').count(), 3);
  for (const char of '+标题') await a.keyboard.press('Backspace');
  if (preview) await a.screenshot({ path: preview + '/slash.png' });
  for (const [query, label, count = 1] of [
    ['+#', '一级标题', 3],
    ['#', '一级标题', 3],
    ['##', '二级标题', 2],
    ['###', '三级标题'],
    ['-', '无序列表', 2],
    ['>', '引用'],
    ['---', '分隔线'],
    ['[]', '待办事项'],
    ['1.', '有序列表'],
    ['**', '粗体'],
  ]) {
    await a.keyboard.type(query);
    await a.getByRole('option', { name: new RegExp(label) }).waitFor();
    assert.equal(await commands.getByRole('option').count(), count);
    assert.match(await commands.getByRole('option').first().innerText(), new RegExp(label));
    for (const char of query) await a.keyboard.press('Backspace');
  }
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
  const read = (p, id) => p.evaluate(async (id) => (await fetch('/api/notes/' + id)).status, id);
  assert.equal(await read(b, id), 404);
  await button(a, '发布').click();
  await button(a, '取消').click();
  assert.equal(await read(b, id), 404);
  await button(a, '发布').click();
  await button(a, '确认发布').click();
  await button(a, '已发布').waitFor();
  const same = await a.context().newPage();
  await same.goto(a.url());
  await body(same).waitFor();
  await button(a, '正在阅读 · 2 个窗口').click();
  await a.getByText('我的其他窗口').waitFor();
  await a.keyboard.press('Escape');
  await same.close();
  await button(a, '正在阅读 · 1 个窗口').waitFor();
  console.log('Draft gate, publication and duplicate tabs OK');
  await b.reload();
  await body(b).waitFor();
  await b.locator('#readers img').first().waitFor();
  const rings = await b.locator('#readers [title]').evaluateAll(nodes => nodes.map(n => getComputedStyle(n).borderColor));
  assert.equal(new Set(rings).size, 2);
  const comments = a.getByRole('region', { name: '评论区' });
  await comments.getByLabel('发表评论').fill('评论交互测试');
  await button(comments, '发表评论').click();
  await button(comments, '编辑').click();
  await comments.getByLabel('编辑批注').fill('修改后的评论');
  await button(comments, '保存').click();
  await comments.getByText('修改后的评论').waitFor();
  await button(comments, '回复').click();
  await comments.getByLabel('发表评论').fill('回复交互测试');
  await button(comments, '发送回复').click();
  await comments.getByText('回复交互测试').waitFor();
  assert((await body(b).innerText()).includes('有序记录'));
  await body(a).click();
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
  await full.focus();
  for (const digit of '1234567894') {
    await a.keyboard.press(digit);
    await a.locator('[aria-keyshortcuts="' + digit + '"][aria-pressed="true"]').waitFor();
  }
  const imagePicker = a.waitForEvent('filechooser');
  await a.keyboard.press('0');
  await (await imagePicker).setFiles([]);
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
  await action(a, '导入导出');
  await a.getByRole('tab', { name: '导入' }).click();
  await a.locator('[role=dialog] input[type=file]').setInputFiles({
    name: '产品设计计划.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(
      '# 协作体验\n\n**重点**：让团队成员在同一份文档中写作、讨论和梳理思路。\n\n## 本周任务\n\n- [x] 整理用户反馈\n- [x] 验证双端同时编辑\n- [ ] 完成移动端体验走查\n\n> 下次设计评审前，请把流程图放进团队画板。',
    ),
  });
  await button(a, '导入为新文档').click();
  await body(a).locator('h1').waitFor();
  assert.equal(await body(a).locator('strong').innerText(), '重点');
  await action(a, '导入导出');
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
  const treeItem = (name) => a.locator('nav [title="' + name + '"]');
  async function context(name, command) {
    await treeItem(name).click({ button: 'right' });
    await a.getByRole('menuitem', { name: command, exact: true }).click();
  }
  async function enterName(name, submit) {
    await a.getByRole('dialog').getByLabel('名称').fill(name);
    await button(a, submit).click();
    await a.getByRole('dialog').waitFor({ state: 'hidden' });
    await treeItem(name).waitFor();
  }
  await context('无标题文档', '重命名');
  await enterName('周报归档', '保存');
  assert.equal(new URL(a.url()).hash.slice(1), child);
  await treeItem('周报归档').click();
  await a.locator('input[aria-label="文档标题"]').waitFor();
  await a.waitForFunction(() => document.querySelector('input[aria-label="文档标题"]')?.value === '团队周记');
  await button(a, '新建知识库').click();
  await enterName('设计库', '创建');
  await context('设计库', '新建子目录');
  await enterName('研究', '创建');
  await context('研究', '新建子文档');
  await a.waitForFunction(
    () => document.querySelector('input[aria-label="文档标题"]')?.value === '无标题文档',
  );
  await button(a, '收起设计库').click();
  assert.equal(await treeItem('研究').count(), 0);
  await button(a, '展开设计库').click();
  await context('设计库', '重命名');
  await enterName('体验库', '保存');
  const newDoc = new URL(a.url()).hash.slice(1);
  const savedTitle = a.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().endsWith('/api/notes/' + newDoc),
  );
  await a.getByLabel('文档标题').fill('用户访谈记录');
  assert.equal((await savedTitle).status(), 200);
  await a.reload();
  await treeItem('无标题文档').waitFor();
  await a.waitForFunction(
    () => document.querySelector('input[aria-label="文档标题"]')?.value === '用户访谈记录',
  );
  if (preview) await a.screenshot({ path: preview + '/tree.png' });
  await context('体验库', '删除');
  await button(a, '确认删除').click();
  await treeItem('体验库').waitFor({ state: 'hidden' });
  await treeItem('研究').waitFor();
  const [bin] = await Promise.all([a.context().waitForEvent('page'), action(a, '回收站')]);
  await bin.waitForURL('**/trash');
  await button(bin, '恢复').click();
  await bin.getByText('已恢复 1 项').waitFor();
  await bin.close();
  await treeItem('体验库').waitFor();
  await a.keyboard.press('Escape');
  await button(a, '收起体验库').click();
  assert.equal(await treeItem('研究').count(), 0);
  await button(a, '展开体验库').click();
  await context('无标题文档', '删除');
  await button(a, '确认删除').click();
  await treeItem('无标题文档').waitFor({ state: 'hidden' });
  await treeItem('产品设计计划').click();
  await a.waitForFunction((id) => location.hash === '#' + id, child);
  console.log('Independent names, folders, child creation and non-cascading delete OK');
  await stores.notes.moveNote({
    ownerId: users[0].id,
    id: child,
    parentId: id,
    index: 0,
    updatedAt: new Date(),
  });
  await a.reload();
  await button(a, '收起周报归档').click();
  assert.equal(await a.locator('nav [title="产品设计计划"]').count(), 0);
  await a.reload();
  await button(a, '展开周报归档').click();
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
  const library = await a.context().newPage();
  await library.goto(origin + '/library');
  await library.getByText('周报归档', { exact: true }).waitFor();
  await button(library, '管理 · 周报归档').click();
  await library.getByRole('menuitem', { name: '仅自己可见' }).click();
  await library.getByText('仅自己', { exact: true }).last().waitFor();
  await library.waitForFunction(() => document.body.innerText.includes('仅自己可见'));
  if (preview) await library.screenshot({ path: preview + '/library.png' });
  await library.close();
  await action(a, '新建画板');
  const canvas = a.locator('canvas[aria-label="协作画板"]');
  await canvas.waitFor();
  await button(a, '矩形').click();
  await a.getByLabel('文档标题').focus();
  await a.keyboard.type('1230');
  assert.equal(await button(a, '矩形').getAttribute('aria-pressed'), 'true');
  const boardId = new URL(a.url()).hash.slice(1);
  await button(a, '发布').click();
  await button(a, '确认发布').click();
  await button(a, '已发布').waitFor();
  assert.equal(await member(a, boardId, 'editor'), 200);
  await b.reload();
  await b.locator('canvas[aria-label="协作画板"]').waitFor();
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
  const pixel = await b.locator('canvas[aria-label="协作画板"]').evaluate((c) => {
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
  assert.equal(
    (await call(b, 'admin', { id: users[1].id, op: 'access', admin: true, denied: [] })).status,
    404,
  );
  const setPublication = async (patch) => {
    assert.equal((await call(a, 'library', { id: boardId, ...patch })).status, 200);
  };
  assert.equal((await call(b, 'library', { id: boardId, published: false })).status, 404);
  await setPublication({ visible: false });
  assert.equal(await read(b, boardId), 404);
  await b
    .getByText(/权限已变化/)
    .first()
    .waitFor({ timeout: 20000 });
  await setPublication({ visible: true });
  assert.equal(await read(b, boardId), 200);
  await setPublication({ published: false });
  assert.equal(await read(b, boardId), 404);
  await setPublication({ published: true });
  assert.equal(await read(b, boardId), 200);
  console.log('Private visibility, live revocation and republish OK');
  await stores.mysql.execute('INSERT INTO user_access VALUES (?,1,JSON_ARRAY())', [users[0].id]);
  const manage = await a.context().newPage();
  manage.setDefaultTimeout(10000);
  manage.on('pageerror', (e) => errors.push(e.message));
  await manage.goto(origin + '/admin');
  await manage.getByLabel('搜索', { exact: true }).fill(users[1].email);
  await button(manage, '管理权限').click();
  for (const label of [
    '新建文档与画板',
    '编辑标题与正文',
    '导出文档与画板',
    '创建知识库与目录',
    '创建团队空间',
  ])
    await manage.getByLabel(label).uncheck();
  if (preview) {
    await manage.waitForTimeout(250);
    await manage.screenshot({ path: preview + '/permissions.png' });
  }
  await button(manage, '保存权限').click();
  await manage.getByText(/已限制 5 项/).waitFor();
  await b.reload();
  await b.locator('canvas[aria-label="协作画板"]').waitFor();
  for (const label of ['新建', '新建知识库', '矩形']) assert.equal(await button(b, label).count(), 0);
  await button(b, '更多操作').click();
  await b.getByRole('menuitem', { name: '我的知识库' }).waitFor();
  assert.equal(await b.getByRole('menuitem', { name: /导入导出|导出文件|导入文件/ }).count(), 0);
  await b.keyboard.press('Escape');
  for (const [path, payload] of [
    ['notes', { title: '拒绝' }],
    ['spaces', { op: 'create', name: '拒绝' }],
    ['nodes', { op: 'create', name: '拒绝' }],
  ]) {
    const result = await call(b, path, payload);
    assert.equal(result.status, 403);
    assert(result.error.requestId);
  }
  assert.equal(
    await b.evaluate(async (id) => (await fetch('/api/notes/' + id + '?export=1')).status, boardId),
    403,
  );
  await button(manage, '管理权限').click();
  await button(manage, '恢复普通用户默认权限').click();
  await manage.getByRole('switch').check();
  manage.on('dialog', (d) => d.accept());
  await button(manage, '保存权限').click();
  await manage.getByRole('dialog').waitFor({ state: 'hidden' });
  await b.reload();
  await button(b, '更多操作').click();
  await b.getByRole('menuitem', { name: '后台管理' }).waitFor();
  assert.equal(await b.getByRole('menuitem', { name: /导入导出|导出文件|导入文件/ }).count(), 1);
  await b.keyboard.press('Escape');
  assert.equal(await b.evaluate(async () => (await fetch('/api/admin')).status), 200);
  const target = await stores.notes.createNote({
    ownerId: users[1].id,
    title: '管理测试' + randomUUID(),
    content: '',
    createdAt: new Date(),
  });
  assert.equal((await call(b, 'library', { id: target.id, published: true })).status, 200);
  await manage.getByRole('tab', { name: '文章管理' }).click();
  await manage.getByLabel('搜索', { exact: true }).fill(target.title);
  await manage.getByText(target.title, { exact: true }).waitFor();
  await button(manage, '移入回收站').click();
  await button(manage, '恢复').click();
  await button(manage, '移入回收站').waitFor();
  await manage.close();
  assert.equal(
    (await call(a, 'admin', { op: 'access', id: users[0].id, admin: false, denied: [] })).status,
    400,
  );
  assert.equal(
    (await call(a, 'admin', { op: 'access', id: users[1].id, admin: false, denied: ['read'] })).status,
    200,
  );
  await b.reload();
  await b.getByText('暂无文档访问权限').waitFor();
  assert.equal(await b.evaluate(async () => (await fetch('/api/notes')).status), 403);
  assert.equal(await b.evaluate(async (id) => (await fetch('/api/notes/' + id)).status, boardId), 403);
  assert.equal(
    (await call(a, 'admin', { op: 'access', id: users[1].id, admin: false, denied: [] })).status,
    200,
  );
  assert.equal(await b.evaluate(async () => (await fetch('/api/admin')).status), 404);
  console.log('Admin grants, restrictions, UI gating, article archive and restore OK');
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
  const draftId = new URL(b.url()).hash.slice(1);
  assert.equal(await read(a, draftId), 404);
  await button(b, '发布').click();
  await button(b, '确认发布').click();
  await button(b, '已发布').waitFor();
  await body(b).click();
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
      () => {
        // 协作光标可能落在词中，姓名浮层不属于文档正文。
        const copy = document.querySelector('.tiptap')?.cloneNode(true);
        copy?.querySelectorAll('.ProseMirror-yjs-cursor').forEach((el) => el.remove());
        return ['断线期间', '远端'].every((s) => copy?.textContent.includes(s));
      },
      null,
      { timeout: 25000 },
    );
  assert.equal(await text(a), await text(b));
  await call(a, 'spaces/' + space.id, { email: users[1].email, role: 'reader' });
  assert.equal((await call(b, 'notes?space=' + space.id, { title: '非法写入' })).status, 404);
  assert.equal((await call(b, 'nodes?space=' + space.id, { op: 'create', name: '非法目录' })).status, 404);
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
  const second = await browser.newPage();
  await second.goto(origin + '/login');
  await second.fill('[name=email]', users[0].email);
  await second.fill('[name=password]', password);
  await second.click('button[type=submit]');
  await button(second, '更多操作').waitFor();
  await button(a,'打开文档侧栏').click();
  await action(a, '修改密码');
  await a.locator('input[autocomplete="current-password"]').fill(password);
  const nextPassword = randomUUID();
  await a.locator('input[autocomplete="new-password"]').first().fill(nextPassword);
  await a.locator('input[autocomplete="new-password"]').last().fill(nextPassword);
  await button(a, '更新密码').click();
  await a.getByText(/密码已更新/).waitFor();
  assert.equal(await second.evaluate(async () => (await fetch('/api/auth/session')).status), 401);
  await second.close();
  console.log('Password update revoked other sessions OK');
  await a.keyboard.press('Escape');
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
  const { testBlocks } = await import('./blocks.mjs');
  const layoutPage = await login();
  await testBlocks(layoutPage, preview);
  await (await import('./numbering.mjs')).numbering(layoutPage);
  await (await import('./clipboard.mjs')).clipboard(layoutPage);
  await action(layoutPage, '新建画板');
  const { testDiagrams } = await import('./diagrams.mjs');
  await testDiagrams(layoutPage, stores, preview);
  const ids = [];
  for (const title of ['回收测试甲', '回收测试乙']) {
    const { note } = await call(layoutPage, 'notes', { title });
    ids.push(note.id);
  }
  async function archiveBatch() {
    for (const id of ids)
      assert.equal(
        (await call(layoutPage, 'notes/' + id + '/members', { operation: 'archive' })).status,
        200,
      );
  }
  await archiveBatch();
  const liveId = new URL(layoutPage.url()).hash.slice(1);
  assert.equal((await call(layoutPage, 'trash', { operation: 'purge', ids: [ids[0], liveId] })).status, 404);
  await layoutPage.goto(origin + '/trash');
  await layoutPage.getByLabel('全选', { exact: true }).check();
  await button(layoutPage, '批量恢复').click();
  await layoutPage.getByText('已恢复 2 项').waitFor();
  await archiveBatch();
  await layoutPage.reload();
  await layoutPage.getByLabel('全选', { exact: true }).check();
  await button(layoutPage, '批量永久删除').click();
  await button(layoutPage, '取消').click();
  await button(layoutPage, '批量永久删除').click();
  await button(layoutPage, '确认永久删除').click();
  await layoutPage.getByText('已永久删除 2 项').waitFor();
  const [deleted] = await stores.mysql.execute('SELECT id FROM notes WHERE id IN (?,?)', ids);
  assert.equal(deleted.length, 0);
  console.log('Trash restore, mixed batch rollback and permanent deletion OK');
  await layoutPage.goto(origin);
  await (await import('./files.mjs')).filesTest(layoutPage);
  await (await import('./saves.mjs')).saves(layoutPage);
  assert.deepEqual(errors, []);
} catch (err) {
  for (const p of browser.contexts().flatMap((c) => c.pages()))
    console.log((await p.locator('body').innerText()).slice(-350));
  throw err;
} finally {
  await browser.close();
  for (const user of users) {
    await stores.mysql.execute('UPDATE knowledge_nodes SET parent_id=NULL WHERE owner_id=?', [user.id]);
    await stores.mysql.execute('UPDATE notes SET parent_id=NULL WHERE owner_id=?', [user.id]);
    await stores.mysql.execute('DELETE FROM users WHERE id=?', [user.id]);
  }
  await stores.close();
}
