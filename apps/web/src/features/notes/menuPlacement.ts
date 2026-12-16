export const MENU_GAP = 4;
export const MENU_MARGIN = 8;

export type MenuAnchor = { left: number; top: number; bottom: number };

export type MenuPlacement = {
  left: number;
  top: number;
  width: number;
  height: number;
  side: 'below' | 'above';
};

/**
 * 计算固定定位菜单的落点与最大高度：
 * 1) 下方放得下完整菜单（desired）就向下展开；
 * 2) 否则上方放得下就向上展开；
 * 3) 上下都放不下时选空间更大的一侧，并用该侧可用高度限制菜单最大高度。
 */
export function placeMenu(anchor: MenuAnchor, desired: number, vw: number, vh: number): MenuPlacement {
  const width = Math.min(264, Math.max(160, vw - MENU_MARGIN * 2));
  const left = Math.max(MENU_MARGIN, Math.min(anchor.left, vw - width - MENU_MARGIN));
  const below = Math.max(0, vh - anchor.bottom - MENU_GAP - MENU_MARGIN);
  const above = Math.max(0, anchor.top - MENU_GAP - MENU_MARGIN);
  const want = Math.max(0, desired);

  if (want <= below) return { left, top: anchor.bottom + MENU_GAP, width, height: below, side: 'below' };
  if (want <= above) return { left, top: anchor.top - MENU_GAP - want, width, height: above, side: 'above' };
  if (above > below) return { left, top: MENU_MARGIN, width, height: above, side: 'above' };
  return { left, top: anchor.bottom + MENU_GAP, width, height: below, side: 'below' };
}
