// Run with the local Vite server running.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { zipSync, strToU8 } from 'fflate';
import { unpack } from '../../apps/server/src/routes/unpack.ts';
import { validateCreateNote } from '@ragdoc/contracts';

const longText = 'a'.repeat(200001);
assert.equal(validateCreateNote({ content: longText }).ok, false);
const rich = (text) => 'ragdoc:tiptap:1\n' + JSON.stringify({
  type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text },
    { type: 'image', attrs: { src: 'data:image/webp;base64,UklGR' + longText } },
  ] }],
});
assert.equal(validateCreateNote({ content: rich('正文') }).ok, true);
assert.equal(validateCreateNote({ content: rich(longText) }).ok, false);

const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  await page.goto('http://localhost:5173');
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
  const zip = zipSync({
    '包/docs/a.md': strToU8('# 标题\n\n![图](../image/图%201.png)\n\n`![code](none.png)`'),
    '包/image/图 1.png': Buffer.from(png, 'base64'),
  });
  const files = await unpack(Buffer.from(zip), 'zip');
  assert.equal(files.length, 2);
  assert.ok(files.every(f => f.data));
  const result = await page.evaluate(async ([md, image]) => {
    const { parseFile } = await import('/src/features/notes/markdown.ts');
    const bytes = entry => Uint8Array.from(atob(entry.data), ch => ch.charCodeAt(0));
    const file = new File([bytes(md)], 'a.md');
    const images = new Map([[image.name, new File([bytes(image)], '图 1.png', { type: 'image/png' })]]);
    const { content } = await parseFile(file, md.name, images);
    const doc = JSON.parse(content.slice(content.indexOf('\n') + 1));
    const img = new Image();
    img.src = doc.content[1].content[0].attrs.src;
    await img.decode();
    const missing = await parseFile(file, md.name, new Map()).catch(e => e.message);
    const mixed = await parseFile(new File(['<b>正文</b> ![图](../image/图%201.png)'], 'b.md'), md.name, images);
    if (!mixed.content.includes('data:image/webp')) throw Error('Missing image in mixed Markdown');
    return [doc.content[0].type, img.naturalWidth, content.includes('none.png'), missing];
  }, files);
  assert.deepEqual(result, ['heading', 300, true, '未找到图片：包/image/图 1.png']);
  const word = zipSync({
    'word/document.xml': strToU8('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>标题</w:t></w:r></w:p></w:body></w:document>'),
  });
  const checks = await page.evaluate(async bytes => {
    const { parseFile } = await import('/src/features/notes/markdown.ts');
    const cases = [
      ['docx', Uint8Array.from(bytes), 'h2 strong'],
      ['md', '# 标题\n\n**强调** ![图](a.png)\n\n- 项目\n\n$$x$$', 'h1,strong,ul li'],
      ['md', '# 标题\n\n**强调** <em>内容</em>', 'h1,strong,em'],
      ['md', '|列|值|\n|---|---|\n|甲\n乙|丙\n丁|\n\n~~~js\nlet x = 1\n~~~', 'th,td br,pre code.language-js'],
      ['html', '<h2>标题</h2><ul><li><b>正文</b></li></ul><script>alert(1)</script>', 'h2,li strong'],
      ['txt', '一\n\n二', 'p:nth-child(3)'],
      ['csv', '列,值\n甲,"a,b"', 'th,td'],
      ['tsv', '列\t值\n甲\t乙', 'th,td'],
    ];
    return Promise.all(cases.map(async ([ext, data, selectors]) => {
      const parsed = await parseFile(new File([data], 'test.' + ext));
      const div = document.createElement('div');
      parsed.preview(div);
      return selectors.split(',').every(s => div.querySelector(s)) && !div.querySelector('script')
        ? 'ok' : div.innerHTML;
    }));
  }, [...word]);
  assert.deepEqual(checks, Array(8).fill('ok'));
} finally {
  await browser.close();
}
