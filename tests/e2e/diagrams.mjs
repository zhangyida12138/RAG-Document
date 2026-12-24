import assert from 'node:assert/strict';
import * as Y from 'yjs';

export async function testDiagrams(a, stores, preview) {
  const button = (name) => a.getByRole('button', { name, exact: true });
  const canvas = a.locator('canvas[aria-label="协作画板"]');
  await canvas.waitFor();
  const id = new URL(a.url()).hash.slice(1);
  async function snapshot(check) {
    for (let i = 0; i < 60; i++) {
      const [[row]] = await stores.mysql.execute('SELECT snapshot FROM note_states WHERE note_id=?', [id]);
      const doc = new Y.Doc();
      if (row) Y.applyUpdate(doc, row.snapshot);
      const items = [...doc.getMap('shapes').values()];
      if (check(items, doc)) return items;
      await a.waitForTimeout(100);
    }
    throw Error('画板未保存预期内容');
  }
  const insert = async (name) => {
    await button('图表').click();
    await a.getByRole('menuitem', { name, exact: true }).click();
    await a.waitForTimeout(220);
  };
  await insert('流程图');
  const saved = await snapshot((items) => items.some((s) => s.tool === '判断'));
  assert.equal(saved.filter((s) => s.tool === '连接').length, 5);
  if (preview) await a.screenshot({ path: preview + '/flow.png' });
  const point = async (text) =>
    canvas.evaluate(
      (c, s) => {
        const m = c.getContext('2d').getTransform(),
          r = c.getBoundingClientRect();
        return [
          r.x + ((m.e + m.a * (s.x + s.w / 2)) * r.width) / c.width,
          r.y + ((m.f + m.d * (s.y + s.h / 2)) * r.height) / c.height,
        ];
      },
      saved.find((s) => s.text === text),
    );
  const start = await point('开始'),
    end = await point('修改后重试');
  const mini = a.getByLabel('画板小地图');
  await mini.waitFor();
  const processPoint = await point('处理请求');
  await a.mouse.move(start[0] - 20, start[1] - 60);
  await a.mouse.down();
  await a.mouse.move(processPoint[0] + 20, processPoint[1] + 30, { steps: 6 });
  await a.mouse.up();
  await a.getByText('已选 2 项').waitFor();
  await a.mouse.move(...start);
  await a.mouse.down();
  await a.mouse.move(start[0] + 16, start[1] + 25, { steps: 4 });
  await a.mouse.up();
  await snapshot(
    (items) =>
      items.filter((s) => s.tool !== '连接' && Math.abs(s.y - saved.find((t) => s.id === t.id).y - 25) < 2)
        .length === 2,
  );
  await a.keyboard.press('Control+z');
  await snapshot((items) =>
    items.some((s) => s.text === '开始' && s.y === saved.find((t) => t.text === '开始').y),
  );
  await a.keyboard.press('Control+a');
  await a.getByText('已选 10 项').waitFor();
  await a.keyboard.press('Delete');
  await snapshot((items) => items.length === 0);
  await a.keyboard.press('Control+z');
  await snapshot((items) => items.length === 10);
  const oldView = await canvas.screenshot();
  await mini.click({ position: { x: 12, y: 20 } });
  assert(!oldView.equals(await canvas.screenshot()));
  await button('适合画布').click();
  await button('连接').click();
  await a.mouse.move(...start);
  await a.mouse.down();
  await a.mouse.move(start[0] + 40, start[1] + 80);
  const interim = await canvas.screenshot();
  await a.mouse.move(...end, { steps: 6 });
  assert(!interim.equals(await canvas.screenshot()));
  await a.mouse.up();
  await snapshot((items) => items.filter((s) => s.tool === '连接').length === 6);
  const zoom = await button('还原 100%').innerText();
  const before = await canvas.screenshot();
  await canvas.hover();
  await a.mouse.wheel(0, 90);
  await a.waitForTimeout(220);
  assert.equal(await button('还原 100%').innerText(), zoom);
  assert(!before.equals(await canvas.screenshot()));
  await a.keyboard.down('Control');
  await a.mouse.wheel(0, -65);
  await a.keyboard.up('Control');
  await a.waitForTimeout(180);
  assert.notEqual(await button('还原 100%').innerText(), zoom);
  // Recenter after zooming so the floating toolbar doesn't cover the target.
  await button('适合画布').click();
  await canvas.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await a.mouse.click(...(await point('处理请求')));
  await button('加判断').click();
  await a.getByLabel('元素内容').fill('需要补充？');
  await button('确定').click();
  await snapshot(
    (items) =>
      items.some((s) => s.text === '需要补充？') && items.filter((s) => s.route === '步骤').length === 7,
  );
  await insert('思维导图');
  await a.waitForTimeout(220);
  const mind = await snapshot((items) => items.filter((s) => s.route === '分支').length === 3);
  const rect = await canvas.boundingBox();
  await a.mouse.click(rect.x + rect.width / 2 - 135, rect.y + rect.height / 2);
  await button('缩小').click();
  await button('缩小').click();
  await a.waitForTimeout(120);
  const badge = await canvas.evaluate(
    (c, s) => {
      const m = c.getContext('2d').getTransform(),
        r = c.getBoundingClientRect();
      return [
        r.x + ((m.e + m.a * (s.x + s.w + 19)) * r.width) / c.width,
        r.y + ((m.f + m.d * (s.y + s.h / 2)) * r.height) / c.height,
      ];
    },
    mind.find((s) => s.text === '中心主题'),
  );
  await a.mouse.click(...badge);
  await button('展开 3').waitFor();
  await button('还原 100%').click();
  await canvas.focus();
  await a.keyboard.press('Control+a');
  await a.getByText('已选 14 项').waitFor();
  await a.keyboard.press('Escape');
  await a.mouse.click(rect.x + rect.width / 2 - 135, rect.y + rect.height / 2);
  await button('展开 3').click();
  await button('添加分支').click();
  await a.getByLabel('元素内容').fill('迭代计划');
  await button('确定').click();
  await snapshot(
    (items) =>
      items.some((s) => s.text === '迭代计划') && items.filter((s) => s.route === '分支').length === 4,
  );
  await insert('ER 图');
  const entities = (await snapshot((items) => items.some((s) => s.route === '关系'))).filter(
    (s) => s.tool === '实体',
  );
  assert.equal(entities.length, 2);
  await a.mouse.dblclick(rect.x + rect.width / 2 - 228, rect.y + rect.height / 2);
  await a.getByLabel('元素内容').fill('组织\nPK id\n名称');
  await button('确定').click();
  await snapshot((items) => items.some((s) => s.text.startsWith('组织')));
  await a.mouse.click(rect.x + rect.width / 2 - 228, rect.y + rect.height / 2);
  await button('关联实体').click();
  await a.getByLabel('元素内容').fill('成员\nPK id');
  await button('确定').click();
  await snapshot(
    (items) =>
      items.some((s) => s.text.startsWith('成员')) && items.filter((s) => s.route === '关系').length === 2,
  );
  const png = await a.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 160;
    c.height = 80;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#e2133a';
    ctx.fillRect(0, 0, 160, 80);
    return c.toDataURL().split(',')[1];
  });
  const [input] = await Promise.all([a.waitForEvent('filechooser'), button('导入图片').click()]);
  await input.setFiles({ name: '标志.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await button('旋转 90°').click();
  await snapshot((items, doc) =>
    items.some((s) => s.tool === '图片' && s.angle === 90 && doc.getMap('images:shapes').get(s.id)?.length),
  );
  await a.getByLabel('旋转角度').fill('35');
  await a.getByLabel('旋转角度').press('Enter');
  await snapshot((items) => items.some((s) => s.tool === '图片' && s.angle === 35));
  await a.reload();
  await canvas.waitFor();
  await button('适合画布').click();
  await a.waitForFunction(() => {
    const c = document.querySelector('canvas[aria-label="协作画板"]');
    const bytes = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 0; i < bytes.length; i += 4)
      if (bytes[i] > 180 && bytes[i + 1] < 60 && bytes[i + 2] < 100) return true;
    return false;
  });
  if (preview) await a.screenshot({ path: preview + '/all.png' });
  await insert('时序图');
  await button('编辑时序图').click();
  await button('添加参与者').click();
  await a.getByLabel('参与者 4', { exact: true }).fill('缓存');
  await button('添加消息').click();
  await a.getByLabel('接收方 5', { exact: true }).selectOption('3');
  await a.getByLabel('消息 5', { exact: true }).fill('读取缓存');
  await button('上移消息 5').click();
  await button('保存时序图').click();
  await snapshot((items) =>
    items.some((s) => s.sequence?.actors[3] === '缓存' && s.sequence.messages[3].label === '读取缓存'),
  );
  await a.reload();
  await canvas.waitFor();
  await button('适合画布').click();
  console.log('Diagrams, branch creation, ER editing, wheel gestures, image upload and rotation OK');
}
