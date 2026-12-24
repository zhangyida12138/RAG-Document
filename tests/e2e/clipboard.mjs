import assert from 'node:assert/strict';
export async function clipboard(a) {
  const body = a.locator('.tiptap');
  const press = (key) => a.keyboard.press(key);
  const row = (t) => body.getByText(t, { exact: true }).first();
  async function copy() {
    return body.evaluate((el) => {
      const dt = new DataTransfer();
      el.dispatchEvent(new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true }));
      return { html: dt.getData('text/html'), text: dt.getData('text/plain') };
    });
  }
  async function paste(data) {
    await body.evaluate((el, data) => {
      const dt = new DataTransfer();
      dt.setData('text/html', data.html);
      dt.setData('text/plain', data.text);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, data);
  }
  await row('乙').click();
  await press('Control+a');
  const data = await copy();

  await row('原末段').click();
  await press('End');
  await press('Enter');
  await paste(data);
  const pasted = body.locator(':scope > ol').last();
  async function check() {
    assert.equal(await pasted.getAttribute('start'), '2');
    assert.equal(await pasted.getAttribute('data-indent'), '1');
    assert.deepEqual(
      await pasted.evaluate((el) =>
        [el, el.querySelector('ol')].map((n) => getComputedStyle(n).listStyleType),
      ),
      ['lower-alpha', 'lower-roman'],
    );
    assert.equal(await pasted.textContent(), '乙一二');
    const ids = await body.locator('[data-block-id]').evaluateAll((ns) => ns.map((n) => n.dataset.blockId));
    assert.equal(ids.length, new Set(ids).size);
  }
  await check();
  await row('原首段').hover();
  await a.getByRole('button', { name: '拖动内容块' }).click();
  await a.getByRole('menuitem', { name: '增加缩进' }).click();
  await row('原首段').click();
  await press('Control+a');
  const indented = await copy();
  await row('原末段').click();
  await press('End');
  await press('Enter');
  await paste(indented);
  assert.equal(await body.locator(':scope > p[data-indent="1"]').count(), 2);
  await a.getByText('已保存', { exact: true }).waitFor();
  await a.reload();
  await pasted.waitFor();
  await check();
  await row('丙').click();
  await press('End');
  await press('Enter');
  await paste(data);
  assert.equal(await body.locator(':scope > ol ol').first().locator(':scope > li').count(), 4);
  const second = body.locator(':scope > ol ol').first();
  async function expectNested(count) {
    const items = second.locator(':scope > li');
    assert.equal(await items.count(), count);
    const inserted = items.nth(3);
    assert.deepEqual(await inserted.locator('p').allTextContents(), ['乙', '一', '二']);
    assert.equal(await inserted.locator(':scope > ol > li').count(), 2);
    assert.equal(await second.locator(':scope > li > p:empty').count(), 0);
  }
  await row('丙').click();
  await press('End');
  // End changes the DOM selection before ProseMirror receives selectionchange.
  await a.waitForFunction(() => {
    const selection = document.querySelector('.tiptap').editor.state.selection;
    return selection.empty && selection.$from.parent.textContent === '丙' && selection.$from.parentOffset === 1;
  });
  await paste(data);
  await expectNested(5);
  const parent = second.locator(':scope > li').nth(1);
  await parent.evaluate((li) => {
    const ps = li.querySelectorAll('p');
    window.getSelection().setBaseAndExtent(ps[0].firstChild, 0, ps[2].firstChild, ps[2].textContent.length);
  });
  await a.waitForFunction(() => getSelection().toString().includes('二'));
  await a.waitForTimeout(80);
  const range = await copy();
  assert.match(range.html, /^<ol.*type="a"/);
  await row('丙').evaluate(el => window.getSelection().collapse(el.firstChild,1));
  await a.waitForTimeout(100);
  await a.waitForFunction(() => getSelection().isCollapsed && getSelection().anchorNode.textContent === '丙');
  await paste(range);
  await expectNested(6);
  await a.getByText('已保存', { exact: true }).waitFor();
  await a.reload();
  await second.waitFor();
  await expectNested(6);
  console.log('Indented clipboard, list markers, same-list paste and reload OK');
}
