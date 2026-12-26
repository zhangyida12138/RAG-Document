import { chromium } from 'playwright';
import { randomUUID } from 'node:crypto';
import { databaseUrl } from '../../apps/server/src/config.ts';
import { createMysqlStores } from '../../apps/server/src/store/mysql.ts';
import { hashPassword } from '../../apps/server/src/security/password.ts';
import * as Y from 'yjs';
import assert from 'node:assert/strict';

const uri = databaseUrl(process.env);
assert(
  !process.env.DATABASE_URL && uri?.startsWith('mysql://ragdoc:') && new URL(uri).hostname === '127.0.0.1',
);
const stores = createMysqlStores(uri);
const password = randomUUID();
const browser = await chromium.launch({ channel: 'chrome' });
const user = await stores.users.create({
  email: randomUUID() + '@example.com',
  displayName: '性能测试',
  passwordHash: await hashPassword(password),
});
const p95 = (samples) => samples.sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1].toFixed(1);
try {
  const create = (title, content) =>
    stores.notes.createNote({ ownerId: user.id, createdAt: new Date(), title, content });
  const text = Array.from({ length: 1000 }, () => '长文输入压力测试。'.repeat(12).slice(0, 100)).join('\n');
  const note = await create('长文测试', text);
  const board = await create('画板测试', 'ragdoc:canvas:1');
  const doc = new Y.Doc();
  const shapes = doc.getMap('shapes');
  doc.transact(() => {
    for (let i = 0; i < 5000; i++) {
      const id = randomUUID();
      shapes.set(id, {
        id,
        tool: '矩形',
        x: (i % 100) * 32,
        y: Math.floor(i / 100) * 32,
        w: 22,
        h: 22,
        color: '#187ae0',
        text: '',
        points: [],
      });
    }
  });
  await stores.mysql.execute('INSERT INTO note_states VALUES (?,?,1)', [
    board.id,
    Buffer.from(Y.encodeStateAsUpdate(doc)),
  ]);
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const origin = process.env.RAGDOC_TEST_PREVIEW === '1' ? 'http://127.0.0.1:5196' : 'http://localhost:5173';
  console.log('Chrome', browser.version(), 'Node', process.version, process.platform, process.arch);
  await p.goto(origin + '/login');
  await p.fill('[name=email]', user.email);
  await p.fill('[name=password]', password);
  await p.click('button[type=submit]');
  await p.waitForURL(origin + '/#' + note.id);
  const editor = p.locator('.tiptap');
  await editor.waitFor();
  await p.waitForFunction((min) => document.querySelector('.tiptap')?.textContent.length >= min, 100000);
  await editor.focus();
  await p.keyboard.press('Home');
  const times = await p.evaluate(async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    const results = [];
    for (let i = 0; i < 55; i++) {
      await frame();
      const start = performance.now();
      if (!document.execCommand('insertText', false, '字')) throw Error('输入失败');
      await frame();
      if (i >= 5) results.push(performance.now() - start);
    }
    return results;
  });
  await p.getByText(/已保存/).waitFor();
  const result = await stores.notes.findNoteById(user.id, note.id);
  assert(result.content.includes('字'.repeat(55)));
  console.log('100k characters, insert to next rAF (50 samples) P95 ms', p95(times));
  await p.goto(origin + '/#' + board.id);
  const canvas = p.locator('canvas[aria-label="协作画板"]');
  await canvas.waitFor();
  await p.getByRole('button', { name: '平移', exact: true }).click();
  // Wait for the seeded #187ae0 rectangles, not just the empty canvas element.
  await p.waitForFunction(() => {
    const el = document.querySelector('canvas[aria-label="协作画板"]');
    const { data } = el.getContext('2d').getImageData(0, 0, Math.min(256, el.width), Math.min(256, el.height));
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === 24 && data[i + 1] === 122 && data[i + 2] === 224) return true;
    }
    return false;
  });
  const before = await canvas.screenshot();
  const box = await canvas.boundingBox();
  await p.mouse.move(box.x + 350, box.y + 180);
  await p.mouse.down();
  const samples = await canvas.evaluate(async (el) => {
    const frames = [];
    let previous;
    for (let i = 0; i < 191; i++) {
      const t = await new Promise((resolve) => requestAnimationFrame(resolve));
      if (i > 10) frames.push(t - previous);
      previous = t;
      el.dispatchEvent(
        new PointerEvent('pointermove', { isPrimary: true, clientX: 500 - i, clientY: 400 - i }),
      );
    }
    return frames;
  });
  await p.mouse.up();
  assert(!before.equals(await canvas.screenshot()), '平移后画布内容未变化');
  console.log('5000 shapes, pan frame interval (180 samples) P95 ms', p95(samples));
} finally {
  await browser.close();
  await stores.mysql.execute('DELETE FROM users WHERE id=?', [user.id]);
  await stores.close();
}
