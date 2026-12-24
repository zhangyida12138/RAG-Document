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
const ids = [];
let browser;
try {
  await vite.listen();
  browser = await chromium.launch({ channel: 'chrome' });
  const headers = { 'x-csrf-token': await server.ensureCsrf() };
  async function register() {
    const response = await server.request('/api/auth/register', {
      method: 'POST', headers, body: { email: randomUUID() + '@example.com', password: TEST_PASSWORD, displayName: '测试用户' },
    });
    assert.equal(response.status, 201);
    ids.push((await response.json()).user.id);
  }
  await register();
  const note = await stores.notes.createNote({
    ownerId: ids[0], title: '本地媒体', content: '', createdAt: new Date(),
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000);
  await page.context().addCookies(server.jar.header().split('; ').map(pair => {
    const [name,value] = pair.split('=');
    return { name, value, url: origin };
  }));


  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/#' + note.id);
  const body = page.getByRole('textbox', { name: '文档正文' });
  await body.click();
  const png = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1]);
  async function chooseImage() {
    await body.focus();
    await page.keyboard.type('/image');
    const picker = page.waitForEvent('filechooser');
    await page.getByRole('option', { name: '图片' }).click();
    return picker;
  }
  const chooser = await chooseImage();
  let resume;
  const hold = new Promise(resolve => { resume = resolve; });
  await page.route('**/api/notes/*/media?*', async route => {
    await hold;
    await route.continue();
  }, { times: 1 });
  await chooser.setFiles({name:'图片.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')});
  await page.getByText('正在上传媒体…').waitFor();
  await body.focus();
  await page.keyboard.insertText('继续输入');
  resume();
  await body.locator('img[src]').waitFor();
  assert.equal(await body.locator('img[src]').evaluate(img => img.nextSibling?.textContent), '继续输入');
  await body.locator('img[src]').first().click();
  await page.getByRole('button',{name:'放大图片'}).click();
  await page.getByRole('button',{name:'125%'}).waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('dialog').waitFor({state:'hidden'});
  await body.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('/音频');
  const [audio] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('option', {name:'音频'}).click(),
  ]);
  const wav = Buffer.alloc(8044);
  wav.write('RIFF'); wav.writeUInt32LE(8036, 4); wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1,20); wav.writeUInt16LE(1,22);
  wav.writeUInt32LE(8000,24); wav.writeUInt32LE(8000,28); wav.writeUInt16LE(1,32);
  wav.writeUInt16LE(8,34); wav.write('data',36); wav.writeUInt32LE(8000,40);
  await audio.setFiles({name:'声音.wav',mimeType:'audio/wav',buffer:wav});
  await body.locator('audio').waitFor();
  await body.evaluate(async el => {
    const c = document.createElement('canvas');
    const recorder = new MediaRecorder(c.captureStream(15), {mimeType:'video/webm'});
    const parts = [];
    recorder.ondataavailable = event => parts.push(event.data);
    const done = new Promise(resolve => recorder.onstop = resolve);
    recorder.start();
    for(let i=0;i<5;i++) {
      c.getContext('2d').fillRect(i,0,10,10);
      await new Promise(resolve=>setTimeout(resolve,80));
    }
    recorder.stop();
    await done;
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(parts, '视频.webm', {type:'video/webm'}));
    const rect = el.getBoundingClientRect();
    el.dispatchEvent(new DragEvent('drop', {dataTransfer, bubbles:true, cancelable:true,
      clientX:rect.left+10,clientY:rect.top+10}));
  });
  await body.locator('video').waitFor();
  await page.getByText('已保存', {exact:true}).first().waitFor();
  await page.reload();
  await page.waitForFunction(() => document.querySelector('.tiptap img[src]')?.naturalWidth &&
    document.querySelector('.tiptap audio')?.readyState && document.querySelector('.tiptap video')?.readyState);
  for (const tag of ['audio', 'video']) {
    await body.locator(tag).evaluate(async element => {
      element.muted = true;
      await element.play();
      element.pause();
    });
  }
  const path = await body.locator('audio').getAttribute('src');
  const partial = await page.request.get(origin+path, {headers:{range:'bytes=0-3'}});
  assert.equal(partial.status(),206);
  assert.equal((await partial.body()).toString(),'RIFF');
  await body.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  const bad = await chooseImage();
  await bad.setFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('invalid')});
  await page.getByText(/文件格式与媒体类型不匹配/).first().waitFor();
  await register();
  assert.equal((await server.request(path)).status,404);
  assert.deepEqual(errors, []);
  console.log('Local media picker, slash command, drag/drop, reload, playback metadata and private access OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
