import * as Y from 'yjs';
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
  const board = await stores.notes.createNote({
    ownerId: ids[0], title: '层级', content: 'ragdoc:canvas:1', createdAt: new Date(),
  });
  const doc = new Y.Doc();
  const shapes = doc.getMap('shapes');
  for (const [i, color] of ['#ff0000', '#00ff00', '#0000ff', '#ffff00'].entries()) {
    const id = String(i);
    shapes.set(id, { id, tool: '矩形', x: 50 + 60 * i, y: 80, w: 100, h: 80,
      angle: 0, color, fillColor: color, text: '', points: [] });
  }
  await stores.mysql.execute('INSERT INTO note_states(note_id,snapshot,revision) VALUES(?,?,1)',
    [board.id, Buffer.from(Y.encodeStateAsUpdate(doc))]);
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  page.setDefaultNavigationTimeout(30000);
  await page.context().addCookies(server.jar.header().split('; ').map(pair => {
    const [name,value] = pair.split('=');
    return { name, value, url: origin };
  }));


  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/#' + board.id);
  const canvas = page.locator('canvas[aria-label="协作画板"]');
  const click = (x, options = {}) => canvas.click({ position: { x, y: 110 }, ...options });
  async function pixel(x, rgb) {
    await page.waitForFunction(([x, rgb]) => {
      const c = document.querySelector('canvas[aria-label="协作画板"]');
      if (!c) return false;
      const d = c.getContext('2d').getImageData(x * c.width / c.clientWidth, 110 * c.height / c.clientHeight, 1, 1).data;
      return rgb.every((value, i) => d[i] === value) && d[3] === 255;
    }, [x, rgb]);
  }
  async function move(x, name) {
    await click(x, { button: 'right' });
    await page.getByRole('menuitem', { name, exact: true }).click();
    await page.getByText('已保存', { exact: true }).first().waitFor();
  }
  const red = [255,0,0], green = [0,255,0], blue = [0,0,255], yellow = [255,255,0];
  await pixel(130, green);
  const afterDraw = () => page.evaluate(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await click(80);
  await afterDraw();
  await pixel(130, green);
  await move(80, '向上一层');
  await click(380);
  await pixel(130, red);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await pixel(130, green);
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await pixel(130, red);
  await canvas.focus();
  await page.keyboard.press('Control+z');
  await pixel(130, green);
  await page.getByLabel('文档标题').focus();
  await page.keyboard.press('Control+y');
  await pixel(130, green);
  await canvas.focus();
  await page.keyboard.press('Control+y');
  await pixel(130, red);
  await page.keyboard.press('Control+z');
  await pixel(130, green);
  await page.keyboard.press('Control+Shift+z');
  await pixel(130, red);
  await move(80, '向下一层');
  await pixel(130, green);
  await click(220);
  await click(80, { modifiers: ['Shift'] });
  await afterDraw();
  await pixel(130, green);
  await pixel(250, yellow);
  await move(80, '置顶');
  await pixel(130, red);
  await pixel(250, blue);
  await move(220, '置底');
  await pixel(130, green);
  await pixel(250, yellow);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await pixel(130, red);
  await page.getByText('已保存', { exact: true }).first().waitFor();
  await page.reload();
  await pixel(130, red);
  await pixel(250, blue);
  const [rows] = await stores.mysql.execute('SELECT snapshot FROM note_states WHERE note_id=?', [board.id]);
  const saved = new Y.Doc();
  Y.applyUpdate(saved, rows[0].snapshot);
  assert.deepEqual(saved.getMap('layers:shapes').get('order'), ['1','3','0','2']);
  await click(80);
  const bounds = await canvas.boundingBox();
  async function resize(x, y, dx, dy) {
    const left = bounds.x + x, top = bounds.y + y;
    await page.mouse.move(left, top);
    await page.mouse.down();
    await page.mouse.move(left + dx, top + dy, { steps: 4 });
    await page.mouse.up();
    await afterDraw();
    await page.getByText('已保存', { exact: true }).first().waitFor();
    const [rows] = await stores.mysql.execute('SELECT snapshot FROM note_states WHERE note_id=?', [board.id]);
    const state = new Y.Doc();
    Y.applyUpdate(state, rows[0].snapshot);
    const shape = state.getMap('shapes').get('0');
    return [shape.x, shape.y, shape.w, shape.h];
  }
  assert.deepEqual(await resize(47, 77, -10, -10), [40, 70, 110, 90]);
  assert.deepEqual(await resize(153, 67, 10, -10), [40, 60, 120, 100]);
  assert.deepEqual(await resize(163, 163, -10, -10), [40, 60, 110, 90]);
  assert.deepEqual(await resize(37, 153, 10, -10), [50, 60, 100, 80]);
  assert.deepEqual(errors, []);
  console.log('Board layer selection, multi-select, undo, persistence and four-corner resize OK');
} finally {
  await browser?.close();
  await vite.close();
  for (const id of ids) await stores.mysql.execute('DELETE FROM users WHERE id=?', [id]);
  await server.close();
}
