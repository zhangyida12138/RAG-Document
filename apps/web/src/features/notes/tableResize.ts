import { TableMap } from '@tiptap/pm/tables';
import type { EditorView } from '@tiptap/pm/view';
import styles from './BlockEditor.module.css';
export function resizeView(view: EditorView) {
  const root = view.dom;
  let cancel: (() => void) | undefined;
  function edge(e: PointerEvent) {
    const cell = e.target instanceof Element ? e.target.closest<HTMLTableCellElement>('td,th') : null;
    if (!cell || !root.contains(cell)) return;
    const r = cell.getBoundingClientRect();
    const horizontal = Math.abs(e.clientX - r.right) <= 6;
    if (!horizontal && Math.abs(e.clientY - r.bottom) > 6) return;
    return { cell, horizontal, r };
  }
  function hover(e: PointerEvent) {
    if (cancel || !view.editable) return;
    const hit = edge(e);
    root.style.cursor = hit ? (hit.horizontal ? 'col-resize' : 'row-resize') : '';
  }
  function start(e: PointerEvent) {
    const hit = edge(e);
    if (!hit || e.button !== 0 || !view.editable || cancel) return;
    const { cell, horizontal, r } = hit;
    const table = cell.closest('table')!;
    const doc = view.state.doc;
    const pos = doc.resolve(view.posAtDOM(cell, 0));
    if (pos.depth < 3 || pos.node(-2).type.name !== 'table') return;
    const node = pos.node(-2),
      base = pos.start(-2);
    const map = TableMap.get(node);
    const rect = map.findCell(pos.before() - base);
    const row = table.rows[rect.bottom - 1]!;
    const cols = Array.from(table.querySelectorAll(':scope > colgroup > col'));
    if (cols.length !== map.width || !row) return;
    const widths = cols.map((col) => Math.round(col.getBoundingClientRect().width));
    const index = rect.right - 1;
    const initial = horizontal ? widths[index]! : row.getBoundingClientRect().height;
    const bounds = table.getBoundingClientRect();
    const guide = document.createElement('div');
    guide.className = styles.resizeGuide!;
    Object.assign(
      guide.style,
      horizontal
        ? { top: bounds.top + 'px', height: bounds.height + 'px', width: '2px' }
        : { left: bounds.left + 'px', width: bounds.width + 'px', height: '2px' },
    );
    document.body.append(guide);
    e.preventDefault();
    e.stopPropagation();
    let value = initial;
    function move(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId) return;
      const delta = horizontal ? ev.clientX - e.clientX : ev.clientY - e.clientY;
      value = Math.round(Math.min(3000, Math.max(horizontal ? 60 : 40, initial + delta)));
      guide.style[horizontal ? 'left' : 'top'] = (horizontal ? r.right : r.bottom) + value - initial + 'px';
      guide.dataset.size = value + ' px';
    }
    function finish(ev: PointerEvent) {
      if (ev.pointerId !== e.pointerId) return;
      move(ev);
      cleanup();
      if (!view.editable || doc !== view.state.doc || Math.abs(value - initial) < 2) return;
      const tr = view.state.tr;
      if (horizontal) {
        widths[index] = value;
        // Freeze the other column widths so the last edge can also resize the entire table.
        for (const offset of new Set(map.map)) {
          const area = map.findCell(offset);
          tr.setNodeAttribute(base + offset, 'colwidth', widths.slice(area.left, area.right));
        }
      } else {
        tr.setNodeAttribute(view.posAtDOM(row, 0) - 1, 'rowHeight', value);
      }
      view.dispatch(tr);
    }
    function escape(ev: KeyboardEvent) {
      if (ev.key === 'Escape') cleanup();
    }
    function cleanup() {
      cancel = undefined;
      guide.remove();
      root.style.cursor = '';
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', cleanup);
      window.removeEventListener('blur', cleanup);
      window.removeEventListener('keydown', escape);
    }
    cancel = cleanup;
    move(e);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', cleanup);
    window.addEventListener('blur', cleanup);
    window.addEventListener('keydown', escape);
  }
  root.addEventListener('pointermove', hover);
  root.addEventListener('pointerdown', start, true);
  return {
    destroy() {
      cancel?.();
      root.style.cursor = '';
      root.removeEventListener('pointermove', hover);
      root.removeEventListener('pointerdown', start, true);
    },
  };
}
