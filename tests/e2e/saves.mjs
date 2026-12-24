import assert from 'node:assert/strict';

export async function saves(a) {
  const button = (name) => a.getByRole('button', { name, exact: true }).first();
  const title = a.locator('input[aria-label="文档标题"]').first();
  const previous = new URL(a.url()).hash;
  await button('新建').click();
  await a.waitForURL((url) => url.hash && url.hash !== previous);
  await title.waitFor();
  const initial = await title.inputValue();
  const id = new URL(a.url()).hash.slice(1);
  const path = '**/api/notes/' + id;
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const writes = [];
  await a.route(path, async (route) => {
    const request = route.request();
    if (request.method() !== 'PATCH') return route.continue();
    writes.push(request.postDataJSON().title);
    started.resolve();
    await gate.promise;
    await route.continue();
  });
  await title.fill('旧请求');
  await a.keyboard.press('Control+s');
  await Promise.race([started.promise, a.waitForTimeout(3000)]);
  assert.deepEqual(writes, ['旧请求']);
  await title.fill(initial);
  await a.keyboard.press('Control+s');
  const reverted = a.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.request().postDataJSON().title === initial,
  );
  gate.resolve();
  assert.ok((await reverted).ok());
  assert.deepEqual(writes, ['旧请求', initial]);
  await a.unroute(path);
  // 服务器已提交，响应在到达页面前丢失。改回初始值仍须重新写入。
  await a.route(
    path,
    async (route) => {
      assert.ok((await route.fetch()).ok());
      await route.abort();
    },
    { times: 1 },
  );
  await title.fill('已提交但未确认');
  await a.keyboard.press('Control+s');
  await button('重试保存').waitFor();
  await title.fill(initial);
  const recovered = a.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.request().postDataJSON().title === initial,
  );
  await button('重试保存').click();
  assert.ok((await recovered).ok());
  await a.getByText(/^已(同步|保存)$/).waitFor();
  await a.route(path, (r) => r.abort());
  await title.fill('断网时仍保留');
  await button('新建').click();
  await button('重试保存').waitFor();
  assert.equal(await title.inputValue(), '断网时仍保留');
  assert.equal(new URL(a.url()).hash, '#' + id);
  await a.unroute(path);
  await button('重试保存').click();
  await button('重试保存').waitFor({ state: 'hidden' });
  await a.getByText(/^已(同步|保存)$/).waitFor();
  await a.route(path, (r) => r.abort(), { times: 1 });
  await a.reload();
  await button('重新加载文档').click();
  await title.waitFor();
  assert.equal(await title.inputValue(), '断网时仍保留');
  await button('更多操作').click();
  await a.getByRole('menuitem', { name: '导入导出' }).click();
  await a.getByRole('tab', { name: '导入' }).click();
  await a
    .locator('[role=dialog] input[type=file]')
    .setInputFiles({ name: '恢复.txt', mimeType: 'text/plain', buffer: Buffer.from('导入失败保留预览') });
  await a.route('**/api/notes?import=1', (r) => r.abort(), { times: 1 });
  await button('导入为新文档').click();
  await a.getByText(/未能确认导入成功/).waitFor();
  await a.getByRole('dialog').getByText('导入失败保留预览').waitFor();
  await button('导入为新文档').click();
  await a.locator('.tiptap').getByText('导入失败保留预览').waitFor();
  console.log('Serialized saves, failed navigation, save/load retry and import recovery OK');
  const move = Promise.withResolvers();
  const routePath = '**/api/notes/*/tree';
  await a.route(
    routePath,
    async (r) => {
      await move.promise;
      await r.abort();
    },
    { times: 1 },
  );
  const current = a.locator('nav [draggable=true][aria-current=true]');
  const other = a.locator('nav [draggable=true]:not([aria-current])').first();
  const count = await a.locator('nav [draggable=true]').count();
  const request = a.waitForRequest(routePath);
  await current.dragTo(other, { targetPosition: { x: 12, y: 3 } });
  await request;
  const before = new URL(a.url()).hash;
  await button('新建').click();
  await a.waitForURL((url) => url.hash && url.hash !== before);
  move.resolve();
  await a.getByText(/移动未完成/).waitFor();
  assert.equal(await a.locator('nav [draggable=true]').count(), count + 1);
  await current.waitFor();
  await a.getByRole('alert').filter({ hasText: '移动未完成' }).getByRole('button', { name: '关闭错误提示' }).click();
  console.log('Failed tree move preserves newly created document OK');
}
