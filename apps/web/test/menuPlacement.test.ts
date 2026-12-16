import assert from 'node:assert/strict';
import test from 'node:test';
import { MENU_GAP, MENU_MARGIN, placeMenu } from '../src/features/notes/menuPlacement.ts';

const vw = 1200;
const vh = 800;

test('下方空间足够时向下展开', () => {
  const anchor = { left: 100, top: 100, bottom: 130 };
  const placed = placeMenu(anchor, 200, vw, vh);
  assert.equal(placed.side, 'below');
  assert.equal(placed.top, anchor.bottom + MENU_GAP);
  assert.equal(placed.left, 100);
});

test('下方放不下、上方放得下时向上弹出且底边贴住锚点', () => {
  const anchor = { left: 100, top: 700, bottom: 730 };
  const placed = placeMenu(anchor, 200, vw, vh);
  assert.equal(placed.side, 'above');
  assert.equal(placed.top, anchor.top - MENU_GAP - 200);
  assert.equal(placed.top + 200, anchor.top - MENU_GAP);
});

test('上下都放不下时选更大空间的一侧并限制最大高度', () => {
  const low = { left: 100, top: 560, bottom: 590 }; // below=198, above=548
  const up = placeMenu(low, 600, vw, vh);
  assert.equal(up.side, 'above');
  assert.equal(up.height, low.top - MENU_GAP - MENU_MARGIN);
  assert.equal(up.top, MENU_MARGIN);

  const high = { left: 100, top: 200, bottom: 230 }; // below=558, above=188
  const down = placeMenu(high, 600, vw, vh);
  assert.equal(down.side, 'below');
  assert.equal(down.top, high.bottom + MENU_GAP);
  assert.equal(down.height, vh - high.bottom - MENU_GAP - MENU_MARGIN);
});

test('横向被夹在视口内，宽度不超上限', () => {
  const anchor = { left: 1190, top: 100, bottom: 130 };
  const placed = placeMenu(anchor, 100, vw, vh);
  assert.equal(placed.width, 264);
  assert.equal(placed.left + placed.width, vw - MENU_MARGIN);
});
