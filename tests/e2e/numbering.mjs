import assert from 'node:assert/strict';
export async function numbering(a) {
  const body = a.locator('.tiptap'),
    title = a.getByLabel('文档标题');
  const press = (key) => a.keyboard.press(key);
  const previous = new URL(a.url()).hash;
  await a.getByRole('button', { name: '新建', exact: true }).first().click();
  await a.waitForFunction(old => location.hash.length > 1 && location.hash !== old, previous);
  await body.locator("table").waitFor({state:"detached"});
  await body.waitFor();
  await title.press('Enter');
  await a.keyboard.insertText('原首段');
  await press('Enter');
  await a.keyboard.insertText('原末段');
  await title.press('Enter');
  await a.keyboard.insertText('1.');
  await press('Enter');
  const rows = body.locator(':scope > ol > li');
  assert.equal(await rows.count(), 2);
  await press('Tab');
  await a.keyboard.insertText('甲');
  await press('Enter');
  await a.keyboard.insertText('乙');
  await press('Enter');
  await press('Tab');
  await a.keyboard.insertText('一');
  await press('Enter');
  await a.keyboard.insertText('二');
  await press('Enter');
  await press('Shift+Tab');
  await a.keyboard.insertText('丙');
  const check = async () => {
    assert.deepEqual(await body.locator(':scope > p').allTextContents(), ['原首段', '原末段']);
    assert.deepEqual(await body.locator('ol ol > li > p').allTextContents(), ['甲', '乙', '一', '二', '丙']);
    assert.deepEqual(
      await body.locator('ol').evaluateAll((ns) => ns.map((n) => getComputedStyle(n).listStyleType)),
      ['decimal', 'lower-alpha', 'lower-roman'],
    );
  };
  await check();
  await a.getByText(/已保存/).waitFor();
  await a.reload();
  await body.locator('ol').first().waitFor();
  await check();
  const selected = '.ProseMirror-selectednode';
  await body.getByText('一', { exact: true }).click();
  for (const selector of ['ol ol ol > li', 'ol ol > li', 'ol > li', 'ol']) {
    await press('Control+a');
    assert.equal(await body.locator(':scope > ' + selector + selected).count(), 1);
  }
  await press('Control+a');
  assert.match(await a.evaluate(() => getSelection().toString()), /原末段/);
  await body.getByText('原首段', { exact: true }).click();
  await press('Meta+a');
  assert.equal(await body.locator('p' + selected).textContent(), '原首段');
  await body.evaluate((el) => el.blur());
  await press('Control+a');
  assert.match(await a.evaluate(() => getSelection().toString()), /甲[\s\S]*原末段/);
  await title.press('Enter');
  await a.keyboard.type('1. ');
  await press('Enter');
  assert.equal(await body.locator(':scope > ol').first().locator(':scope > li').count(), 2);
  console.log('Title Enter, ordered lists, nesting and reload OK');
}
