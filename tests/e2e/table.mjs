import assert from 'node:assert/strict';
export async function testTable(a) {
  const table = a.locator('.tiptap table');
  const button = (name) => a.getByRole('menuitem', { name, exact: true });
  const row = (i) => table.locator('tr').nth(i);
  const cell = (i, j) => row(i).locator('td,th').nth(j);
  await cell(3, 3).click({ button: 'right' });
  await button('删除行').click();
  assert.equal(await table.locator('tr').count(), 3);
  await cell(2, 3).click({ button: 'right' });
  await button('删除列').click();
  assert.equal(await row(2).locator('td').count(), 3);
  const first = cell(1, 0);
  async function drag(x, y, toX, toY) {
    await a.mouse.move(x, y);
    await a.mouse.down();
    await a.mouse.move(toX, toY, { steps: 12 });
    await a.mouse.up();
  }
  const r = await first.boundingBox();
  await drag(r.x + r.width - 2, r.y + 12, r.x + r.width - 52, r.y + 12);
  const after = await first.boundingBox();
  assert(Math.abs(after.width - r.width + 50) < 3, JSON.stringify({ after, r }));
  await drag(after.x + 25, after.y + after.height - 2, after.x + 25, after.y + after.height + 38);
  const resized = await first.boundingBox();
  assert(Math.abs(resized.height - r.height - 40) < 3, JSON.stringify({ resized, r }));
  const dest = await cell(1, 1).boundingBox();
  await drag(r.x + 15, r.y + 18, dest.x + 34, dest.y + 18);
  await first.click({ button: 'right' });
  await button('合并单元格').click();
  assert.equal(await first.getAttribute('colspan'), '2');
  await a.getByText('已保存', { exact: true }).waitFor();
  await a.reload();
  await first.waitFor();
  assert.equal(await first.getAttribute('colspan'), '2');
  assert(Math.abs((await first.boundingBox()).height - resized.height) < 3);
  await first.click();
  await first.click({ button: 'right' });
  await button('拆分单元格').click();
  assert.equal(await row(1).locator('td').count(), 3);
  assert(Math.abs((await first.boundingBox()).width - after.width) < 3);
  assert.match(await first.textContent(), /表格验收/);
  const bottom = await cell(2, 0).boundingBox();
  const top = await first.boundingBox();
  await drag(top.x + 15, top.y + 18, bottom.x + 20, bottom.y + 15);
  await first.click({ button: 'right' });
  await button('合并单元格').click();
  assert.equal(await first.getAttribute('rowspan'), '2');
  await first.click({ button: 'right' });
  await button('拆分单元格').click();
  assert.equal(await row(2).locator('td').count(), 3);
  await first.click();
  assert.equal(await a.getByRole('menuitem').count(), 0);
  async function context(target, name) {
    await target.click({ button: 'right' });
    await button(name).click();
  }
  await context(first, '在上方插入一行');
  assert.match(await cell(2, 0).textContent(), /表格验收/);
  await context(cell(2, 0), '在左侧插入一列');
  assert.match(await cell(2, 1).textContent(), /表格验收/);
  async function selectRange(from, to, key) {
    const start = await from.boundingBox(),
      end = await to.boundingBox();
    await drag(start.x + 12, start.y + 16, end.x + 25, end.y + 16);
    await a.keyboard.press(key);
  }
  await selectRange(cell(1, 0), cell(1, 3), 'Delete');
  assert.equal(await table.locator('tr').count(), 3);
  await selectRange(cell(0, 0), cell(2, 0), 'Backspace');
  assert.equal(await row(1).locator('td').count(), 3);
  assert.match(await first.textContent(), /表格验收/);
  await context(first, '选择整行');
  await a.keyboard.press('Delete');
  assert.equal(await table.locator('tr').count(), 2);
  console.log('Table delete, resize, merge, reload and split OK');
}
