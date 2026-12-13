import assert from 'node:assert/strict';
import { zipSync, unzipSync } from 'fflate';
import { gunzipSync } from 'node:zlib';

export async function filesTest(a) {
  const button = (name) => a.getByRole('button', { name, exact: true });
  async function menu(name) {
    await button('更多操作').click();
    await a.getByRole('menuitem', { name, exact: true }).click();
  }
  const xml =
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>项目计划</w:t></w:r></w:p><w:p><w:r><w:t>正文验收</w:t></w:r></w:p></w:body></w:document>';
  const word = zipSync({ 'word/document.xml': Buffer.from(xml) });
  for (const [name, content, selector, value] of [
    ['文本.txt', '# 文本', 'p', '# 文本'],
    ['清单.csv', '名称,内容\r\n任务,"甲,乙"', 'td', '甲,乙'],
    ['记录.tsv', '编号\t名称\n1\t测试', 'td', '测试'],
    ['网页.html', '<h2>网页标题</h2><script>throw Error()</script>', 'h2', '网页标题'],
    ['计划.docx', word, 'h1', '项目计划'],
    ['文档.md', '# 标题测试\n\n1. 第一项\n2. \n3. 第三项', 'h1', '标题测试'],
  ]) {
    await menu('导入导出');
    await a.getByRole('tab', { name: '导入' }).click();
    await a
      .locator('[role=dialog] input[type=file]')
      .setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(content) });
    await button('导入为新文档').click();
    await a
      .locator('.tiptap ' + selector)
      .filter({ hasText: value })
      .first()
      .waitFor();
    await a.getByText(/^已(同步|保存)$/).waitFor();
    if (name === '文档.md') {
      assert.deepEqual(await a.locator('.tiptap ol > li > p').allTextContents(), ['第一项', '', '第三项']);
    }
  }
  await menu('导入导出');
  await a.getByLabel('全选当前知识库').check();
  const packs = [];
  let tar, count;
  for (const kind of ['zip', 'tar', 'tar.gz', 'md']) {
    await a.getByLabel('打包格式').selectOption(kind);
    const [dl] = await Promise.all([
      a.waitForEvent('download'),
      button('导出 ' + (kind === 'md' ? 'Markdown' : kind.toUpperCase())).click(),
    ]);
    const bytes = Buffer.concat(await (await dl.createReadStream()).toArray());
    assert(dl.suggestedFilename().endsWith('.' + kind));
    if (kind !== 'md')
      packs.push({ name: dl.suggestedFilename(), mimeType: 'application/octet-stream', buffer: bytes });
    if (kind === 'zip') {
      count = Object.keys(unzipSync(bytes)).length;
      assert(count >= 6);
    } else if (kind === 'tar') tar = bytes;
    else if (kind === 'tar.gz') assert.equal(gunzipSync(bytes).length, tar.length);
    else assert.match(bytes.toString(), /正文验收/);
  }
  await a.keyboard.press('Escape');
  const mixed = zipSync({
    '目录/保留.md': Buffer.from('# 保留'),
    '错误.csv': Buffer.from('a,"broken'),
    '不支持.pdf': Buffer.from('pdf'),
    '正常.txt': Buffer.from('普通段落'),
  });
  packs.push({ name: '混合.zip', mimeType: 'application/zip', buffer: Buffer.from(mixed) });
  for (const pack of packs) {
    await menu('导入导出');
    await a.getByRole('tab', { name: '导入' }).click();
    await a.locator('[role=dialog] input[type=file]').setInputFiles(pack);
    await button('开始批量导入').click();
    await button('完成').waitFor();
    const result = await a.getByRole('dialog').innerText();
    if (pack.name === '混合.zip') {
      assert.match(result, /成功 2 个，失败 2 个/);
      assert.match(result, /错误.csv/);
      assert.match(result, /不支持.pdf/);
    } else assert(result.includes('成功 ' + count + ' 个，失败 0 个'), result);
    await button('完成').click();
  }
  console.log('Archive roundtrip and per-file errors OK');
  console.log('Six imports and four export formats OK');
}
