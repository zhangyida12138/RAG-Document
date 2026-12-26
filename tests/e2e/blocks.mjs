import assert from 'node:assert/strict';
export async function testListMoves(page) {
  const body = page.locator('.tiptap');
  await body.click();
  await body.evaluate(el => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html',
      '<ul><li><p>父项</p><ul><li>子甲</li><li>子乙</li></ul></li><li>末项</li></ul>' +
      '<p>中间</p><ul><li>另甲</li><li>另乙</li></ul><p>结尾</p>' +
      '<ol><li>编号甲</li><li>编号乙</li></ol>' +
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true">完成</li>' +
      '<li data-type="taskItem">待办</li></ul>');
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  const row = text => body.locator('p').filter({ hasText: text });
  const grip = page.getByRole('button', { name: '拖动内容块' });
  async function move(from, to, mode = 'gutter') {
    await row(from).hover();
    const g = await grip.boundingBox();
    const r = await row(to).boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2, { steps: 25 });
    if (mode === 'group') await page.keyboard.down('Shift');
    await page.mouse.down();
    const x = mode === 'gutter' ? g.x + g.width / 2
      : mode === 'left' ? r.x + 8 : mode === 'right' ? r.x + r.width - 90 : r.x + r.width / 2;
    await page.mouse.move(x, r.y + r.height * 0.8, { steps: 10 });
    const ghost = page.locator('[data-drop-ghost]');
    assert.equal((await ghost.locator('p').allTextContents()).join('') || await ghost.textContent(), mode === 'group' ? '另甲子甲另乙' : from);
    await page.mouse.up();
    if (mode === 'group') await page.keyboard.up('Shift');
  }
  const id = await row('子甲').getAttribute('data-block-id');
  await move('子甲', '子乙');
  assert.deepEqual(await body.locator('ul ul p').allTextContents(), ['子乙', '子甲']);
  await move('子甲', '另甲', 'center');
  await move('子乙', '父项', 'center');
  assert.equal(await body.locator('ul ul').count(), 0);
  assert.deepEqual(await body.locator(':scope > ul').first().locator('p').allTextContents(), ['父项', '子乙', '末项']);
  await move('另甲', '结尾', 'group');
  assert.equal(await row('子甲').getAttribute('data-block-id'), id);
  assert.deepEqual((await body.locator('p').allTextContents()).slice(4, 8), ['结尾', '另甲', '子甲', '另乙']);
  await move('编号甲', '编号乙');
  assert.deepEqual(await body.locator('ol p').allTextContents(), ['编号乙', '编号甲']);
  await move('完成', '待办');
  assert.deepEqual(await body.locator('ul[data-type="taskList"] p').allTextContents(), ['待办', '完成']);
  assert(await body.locator('input[type=checkbox]').last().isChecked());
  await move('中间', '结尾', 'left');
  await move('另乙', '编号甲', 'right');
  assert.deepEqual(await body.locator('[data-column]').allTextContents(), ['中间', '结尾', '编号乙编号甲', '另乙']);
}

export async function testBlocks(a, preview) {
  const body = a.locator('.tiptap');
  await a.getByRole('button', { name: '新建', exact: true }).first().click();
  await body.waitFor();
  await body.click();
  for (const line of ['段落甲', '段落乙', '段落丙']) {
    await a.keyboard.insertText(line);
    await a.keyboard.press('Enter');
  }
  const row = (text) => body.locator('p').filter({ hasText: text });
  const grip = a.getByRole('button', { name: '拖动内容块' });
  const start = await row('段落甲').getAttribute('data-block-id');
  assert(start);
  async function drag(from, to, edge) {
    await row(from).hover();
    await grip.waitFor();
    const r = await row(to).boundingBox();
    const b = await grip.boundingBox();
    await a.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 25 });
    await a.waitForTimeout(380);
    assert(await grip.isVisible());
    await a.mouse.down();
    await a.mouse.move(
      edge === 'gutter'
        ? b.x + b.width / 2
        : edge === 'right'
          ? r.x + r.width - 15
          : edge === 'indent'
            ? r.x + 35
            : r.x + r.width / 2,
      r.y + (edge === 'after' ? r.height - 3 : r.height / 2),
      { steps: 8 },
    );
    const ghost = a.locator('[data-drop-ghost]');
    assert.equal(await ghost.textContent(), from);
    const predicted = await ghost.boundingBox();
    if (edge === 'cancel') await a.keyboard.press('Escape');
    await a.mouse.up();
    await ghost.waitFor({ state: 'detached' });
    if (edge === 'cancel') return;
    const actual = await row(from).boundingBox();
    for (const key of ['x', 'y', 'width'])
      assert(Math.abs(actual[key] - predicted[key]) < 3, JSON.stringify({ edge, actual, predicted }));
  }
  await drag('段落甲', '段落丙', 'cancel');
  assert.deepEqual((await body.locator('p').allTextContents()).slice(0, 3), ['段落甲', '段落乙', '段落丙']);
  await drag('段落乙', '段落甲', 'gutter');
  assert.deepEqual((await body.locator('p').allTextContents()).slice(0, 3), ['段落乙', '段落甲', '段落丙']);
  await drag('段落乙', '段落甲', 'gutter');
  assert.deepEqual((await body.locator('p').allTextContents()).slice(0, 3), ['段落甲', '段落乙', '段落丙']);
  await drag('段落甲', '段落乙', 'after');
  assert.deepEqual((await body.locator('p').allTextContents()).slice(0, 3), ['段落乙', '段落甲', '段落丙']);
  await drag('段落甲', '段落甲', 'indent');
  assert(+(await row('段落甲').getAttribute('data-indent')) > 0);
  await drag('段落甲', '段落丙', 'right');
  await body.locator('[data-columns]').waitFor();
  await row('段落甲').click();
  for (const selector of ['p', '[data-column]', '[data-columns]']) {
    await a.keyboard.press('Alt+a');
    await body.locator(selector + '.ProseMirror-selectednode').waitFor();
  }
  await a.keyboard.press('Alt+a');
  assert.match(await a.evaluate(() => window.getSelection().toString()), /段落乙[\s\S]*段落甲/);
  await row('段落甲').click();
  assert.equal(await row('段落甲').getAttribute('data-block-id'), start);
  await a.getByText(/已保存/).waitFor();
  await a.reload();
  await body.locator('[data-columns]').waitFor();
  assert.equal(await row('段落甲').getAttribute('data-block-id'), start);
  const ids = await body.locator('[data-block-id]').evaluateAll((ns) => ns.map((n) => n.dataset.blockId));
  assert.equal(new Set(ids).size, ids.length);
  assert(ids.length >= 7);
  const saved = await a.evaluate(
    async () => (await (await fetch('/api/notes/' + location.hash.slice(1))).json()).note.content,
  );
  assert(saved.includes(start));
  if (preview) await a.screenshot({ path: preview + '/blocks.png' });
  await a.getByRole('button', { name: '更多操作', exact: true }).click();
  await a.getByRole('menuitem', { name: '导入导出' }).click();
  const [download] = await Promise.all([
    a.waitForEvent('download'),
    a.getByRole('button', { name: '导出 Markdown', exact: true }).click(),
  ]);
  const md = Buffer.concat(await (await download.createReadStream()).toArray()).toString();
  assert.match(md, /段落乙[\s\S]*段落丙[\s\S]*段落甲/);
  await a.keyboard.press('Escape');
  await a.getByRole('dialog').waitFor({ state: 'hidden' });
  await drag('段落甲', '段落乙', 'after');
  await body.locator('[data-columns]').waitFor({ state: 'detached' });
  assert.deepEqual((await body.locator('p').allTextContents()).slice(0, 3), ['段落乙', '段落甲', '段落丙']);
  assert.equal((await row('段落丙').boundingBox()).width, (await row('段落乙').boundingBox()).width);
  await drag('段落甲', '段落丙', 'right');
  await row('段落甲').hover();
  await grip.click();
  await a.getByRole('menuitem', { name: '合并为单栏' }).click();
  await body.locator('[data-columns]').waitFor({ state: 'detached' });
  assert.equal(await row('段落甲').getAttribute('data-block-id'), start);
  await row('段落乙').hover();
  await grip.click();
  await body.locator('p.ProseMirror-selectednode').filter({ hasText: '段落乙' }).waitFor();
  await a.keyboard.press('Backspace');
  await row('段落乙').waitFor({ state: 'detached' });
  await row('段落丙').click();
  await a.keyboard.press('Alt+a');
  await a.keyboard.press('Delete');
  await row('段落丙').waitFor({ state: 'detached' });
  assert.equal(await row('段落甲').count(), 1);
  await row('段落甲').click();
  await a.keyboard.press('End');
  await a.keyboard.press('Enter');
  await a.keyboard.type('- ');
  await a.keyboard.insertText('列表内容');
  for (const selector of ['p', 'li', 'ul']) {
    await a.keyboard.press('Alt+a');
    await body.locator(selector + '.ProseMirror-selectednode').waitFor();
  }
  await a.keyboard.press('Alt+a');
  assert.match(await a.evaluate(() => window.getSelection().toString()), /段落甲[\s\S]*列表内容/);
  await row('段落甲').hover();
  await grip.click();
  await a.keyboard.press('Alt+a');
  assert.match(await a.evaluate(() => window.getSelection().toString()), /段落甲[\s\S]*列表内容/);
  async function nextEditor() {
    const previous = await body.elementHandle();
    await a.getByRole('button', { name: '新建', exact: true }).first().click();
    await a.waitForFunction(node => !node.isConnected, previous);
    await previous.dispose();
    await body.click();
    await body.locator(':scope > p').first().waitFor();
  }
  await nextEditor();
  await testListMoves(a);
  await nextEditor();
  await a.keyboard.insertText('/table');
  await a.getByRole('option', { name: /3 × 3/, selected: true }).waitFor();
  await a.keyboard.press('Enter');
  const table = body.locator('table');
  await table.waitFor();
  assert.equal(await table.locator('tr').count(), 3);
  await table.locator('td').first().click();
  await a.keyboard.insertText('表格验收');
  for (const name of ['在下方插入一行', '在右侧插入一列']) {
    await table.locator('td').first().click({ button: 'right' });
    await a.getByRole('menuitem', { name }).click();
  }
  assert.equal(await table.locator('tr').count(), 4);
  assert.equal(await table.locator('tr').last().locator('td').count(), 4);
  await a.getByText(/已保存/).waitFor();
  await a.reload();
  await table.getByText('表格验收').waitFor();
  assert.equal(await table.locator('tr').count(), 4);
  assert.equal(await table.locator('tr').last().locator('td').count(), 4);
  const { testTable } = await import('./table.mjs');
  await testTable(a);
  console.log('Table and column collapse OK');
  console.log('Block IDs, reorder, indent, columns and reload OK');
}
