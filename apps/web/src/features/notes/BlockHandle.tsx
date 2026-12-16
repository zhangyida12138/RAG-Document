import type { MediaKind } from '@ragdoc/contracts';
import { commentOn } from './Comments.tsx';
import type { Editor } from '@tiptap/react';
import { Menu } from '@mantine/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { useEffect, useRef, useState } from 'react';
import { GripVertical, Minus, Plus } from 'lucide-react';
import { indent, unwrapLastColumn } from './layout.ts';
import { applyCommand, blockCommands, useBlockPicker } from './Slash.tsx';
import styles from './BlockEditor.module.css';

type Side = 'before' | 'after' | 'left' | 'right';
function gripCenter(item: HTMLElement, rect: DOMRect) {
  if (item.matches('hr')) return rect.top + rect.height / 2;
  const line = item.matches('ul,ol,blockquote') ? item.querySelector('p') ?? item : item;
  const box = line === item ? rect : line.getBoundingClientRect();
  const style = getComputedStyle(line);
  const top = parseFloat(style.borderTopWidth) + parseFloat(style.paddingTop);
  const height = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
  return box.top + Math.min(box.height / 2, top + height / 2);
}

function position(editor: Editor, id: string) {
  let result = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.attrs.blockId === id) result = pos;
    return result === -1;
  });
  return result;
}
function adjust(editor: Editor, id: string, delta: number) {
  const pos = position(editor, id);
  if (pos < 0) return;
  const { state, view } = editor;
  view.dispatch(
    state.tr.setNodeAttribute(pos, 'indent', indent(state.doc.nodeAt(pos)!.attrs.indent + delta)),
  );
}
function move(editor: Editor, id: string, to: string, side: Side) {
  const src = position(editor, id),
    dst = position(editor, to);
  if (src < 0 || dst < 0 || src === dst) return;
  const { state, view } = editor;
  const source = state.doc.nodeAt(src)!,
    target = state.doc.nodeAt(dst)!;
  if ((src < dst && dst < src + source.nodeSize) || (dst < src && src < dst + target.nodeSize)) return;
  const tr = state.tr;
  if (!unwrapLastColumn(tr, src)) tr.delete(src, src + source.nodeSize);
  let at = tr.mapping.map(dst);
  if (tr.doc.nodeAt(at) !== target) {
    at = -1;
    tr.doc.descendants((n, pos) => {
      if (n.attrs.blockId === to) at = pos;
      return at === -1;
    });
    if (at < 0) return;
  }
  if (side === 'left' || side === 'right') {
    if (
      state.doc.resolve(dst).depth !== 0 ||
      target.type.name === 'columns' ||
      source.type.name === 'columns'
    )
      return;
    const pair = side === 'left' ? [source, target] : [target, source];
    const cells = pair.map((n) => state.schema.nodes.column!.create(null, n));
    tr.replaceWith(at, at + target.nodeSize, state.schema.nodes.columns!.create(null, cells));
  } else {
    tr.insert(at + (side === 'after' ? target.nodeSize : 0), source);
  }
  view.dispatch(tr);
}
export function BlockHandle({
  editor,
  boards,
  openReference,
  pick,
}: {
  editor: Editor;
  boards: boolean;
  openReference: () => void;
  pick: (kind: MediaKind) => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const plusRef = useRef<HTMLButtonElement>(null);
  const target = useRef('');
  const [selected, select] = useState('');
  const opened = useRef(false);
  const picker = useBlockPicker((item) => {
    const id = target.current;
    if (!id) return;
    const pos = position(editor, id);
    const node = pos < 0 ? null : editor.state.doc.nodeAt(pos);
    if (!node) return;
    const after = pos + node.nodeSize;
    editor.chain().focus().insertContentAt(after, { type: 'paragraph' }).run();
    if (editor.state.doc.nodeAt(after)?.type.name === 'paragraph')
      editor.chain().focus().setTextSelection(after + 1).run();
    applyCommand(editor.chain().focus(), item, openReference, pick);
  });
  const picking = useRef(false);
  picking.current = picker.isOpen;
  const clicked = useRef('');
  function close() {
    opened.current = false;
    select('');
  }
  function clearNodeSelection() {
    const { state, view } = editor;
    const selection = state.selection;
    if (!(selection instanceof NodeSelection)) return;
    view.dispatch(state.tr.setSelection(TextSelection.near(state.doc.resolve(selection.from), 1)));
  }
  function singleColumn() {
    const pos = position(editor, selected);
    if (pos < 0) return;
    const { state, view } = editor;
    const resolved = state.doc.resolve(pos);
    for (let d = resolved.depth; d > 0; d--) {
      if (resolved.node(d).type.name !== 'columns') continue;
      const pair = resolved.node(d);
      const content = pair.child(0).content.append(pair.child(1).content);
      view.dispatch(state.tr.replaceWith(resolved.before(d), resolved.after(d), content));
      return;
    }
  }
  const selectedPos = selected ? position(editor, selected) : -1;
  const inColumns = selectedPos >= 0 && editor.state.doc.resolve(selectedPos).parent.type.name === 'column';
  function insertDivider() {
    const pos = position(editor, selected);
    if (pos < 0) return;
    const { doc } = editor.state;
    const after = pos + doc.nodeAt(pos)!.nodeSize;
    const blocks = [{ type: 'horizontalRule' }];
    if (!doc.resolve(after).nodeAfter) blocks.push({ type: 'paragraph' });
    editor.chain().focus().insertContentAt(after, blocks).run();
  }
  function step(delta: number) {
    const { state } = editor;
    const pos = position(editor, selected);
    if (pos < 0) return;
    const at = state.doc.resolve(pos),
      index = at.index() + delta;
    if (index < 0 || index >= at.parent.childCount) return;
    move(editor, selected, at.parent.child(index).attrs.blockId, delta < 0 ? 'before' : 'after');
  }

  useEffect(() => {
    const grip = ref.current!,
      plus = plusRef.current!,
      host = grip.parentElement!;
    const root = host.querySelector<HTMLElement>('.tiptap');
    if (!root) return;
    let active: HTMLElement | undefined, drag: { id: string; x: number; y: number } | undefined;
    let hideTimer = 0;
    const pin = () => window.clearTimeout(hideTimer);
    const preview = document.createElement('div');
    preview.className = styles.body + ' ' + styles.dropPreview;
    preview.inert = true;
    preview.setAttribute('aria-hidden', 'true');
    preview.dataset.dropPreview = '';
    const copies = new Map<Element, HTMLElement>();
    let restore: (() => void) | undefined,
      lastDrop = '';
    // Keep hit testing on the original layout so moving the preview cannot move its own target.
    function show(item: HTMLElement, level: number) {
      if (!root || !active || !drag || !targetId) return clear();
      const same = item === active;
      const key = targetId + ':' + (same ? level : side);
      if (key === lastDrop) return;
      restore?.();
      restore = undefined;
      if (!preview.isConnected) {
        const copy = root.cloneNode(true) as HTMLElement;
        copy.classList.remove('tiptap');
        copy.removeAttribute('contenteditable');
        const nodes = root.querySelectorAll('*');
        copy.querySelectorAll<HTMLElement>('*').forEach((el, i) => {
          const original = nodes[i]!;
          copies.set(original, el);
          el.removeAttribute('id');
          el.removeAttribute('contenteditable');
          el.classList.remove('ProseMirror-selectednode');
          if (
            el instanceof HTMLCanvasElement &&
            original instanceof HTMLCanvasElement &&
            original.width &&
            original.height
          )
            el.getContext('2d')?.drawImage(original, 0, 0);
        });
        preview.replaceChildren(copy);
        host.appendChild(preview);
        root.classList.add(styles.dragSource!);
        preview.style.top =
          root.getBoundingClientRect().top - host.getBoundingClientRect().top - copy.offsetTop + 'px';
      }
      const source = copies.get(active),
        dest = copies.get(item);
      if (!source || !dest || (!same && (source.contains(dest) || dest.contains(source)))) return clear();
      lastDrop = key;
      source.dataset.dropGhost = '';
      if (same) {
        const original = source.style.marginInlineStart;
        const previous = source.dataset.indent;
        source.style.marginInlineStart = level * 24 + 'px';
        if (level) source.dataset.indent = String(level);
        else delete source.dataset.indent;
        restore = () => {
          source.style.marginInlineStart = original;
          if (previous) source.dataset.indent = previous;
          else delete source.dataset.indent;
        };
        return;
      }
      const slot = document.createComment('source');
      source.replaceWith(slot);
      const parent = slot.parentElement;
      let restoreColumns = () => {};
      if (parent?.hasAttribute('data-column') && !parent.childElementCount) {
        const pair = parent.parentElement!;
        const other = parent.nextElementSibling ?? parent.previousElementSibling!;
        const remaining = Array.from(other.childNodes);
        const anchor = document.createComment('columns');
        pair.replaceWith(anchor, ...remaining);
        restoreColumns = () => {
          other.append(...remaining);
          anchor.replaceWith(pair);
        };
      }
      if (side === 'left' || side === 'right') {
        const pair = document.createElement('div');
        pair.dataset.columns = '';
        dest.replaceWith(pair);
        for (const child of side === 'left' ? [source, dest] : [dest, source]) {
          const cell = document.createElement('div');
          cell.dataset.column = '';
          cell.append(child);
          pair.append(cell);
        }
        restore = () => {
          pair.replaceWith(dest);
          slot.replaceWith(source);
          restoreColumns();
        };
      } else {
        if (side === 'before') dest.before(source);
        else dest.after(source);
        restore = () => {
          slot.replaceWith(source);
          restoreColumns();
        };
      }
    }
    let targetId: string | undefined,
      side: Side = 'before';
    function clear() {
      preview.remove();
      preview.replaceChildren();
      copies.clear();
      root?.classList.remove(styles.dragSource!);
      restore = undefined;
      lastDrop = '';
      targetId = undefined;
    }
    function stop() {
      clear();
      drag = undefined;
      active = undefined;
      grip.hidden = true;
      plus.hidden = true;
      document.body.style.removeProperty('user-select');
    }
    function block(el: Element | null) {
      const item = el?.closest<HTMLElement>('.tiptap > *,[data-column] > *');
      return item && root?.contains(item) ? item : undefined;
    }
    function idOf(item: HTMLElement) {
      if (item.dataset.blockId) return item.dataset.blockId;
      if (!item.parentElement) return;
      const pos = editor.view.posAtDOM(
        item.parentElement!,
        Array.prototype.indexOf.call(item.parentElement!.children, item),
      );
      return editor.state.doc.nodeAt(pos)?.attrs.blockId as string | undefined;
    }
    function hover(e: PointerEvent) {
      pin();
      if (opened.current || drag || grip.contains(e.target as Element)) return;
      const item = block(e.target as Element);
      if (!item) return;
      const rect = item.getBoundingClientRect(),
        base = host.getBoundingClientRect();
      active = item;
      target.current = idOf(item) ?? '';
      const top = gripCenter(item, rect) - base.top - grip.offsetHeight / 2;
      const min = 2 - base.left;
      const space = rect.left - base.left;
      const gripLeft = Math.max(min, space - 30);
      grip.hidden = false;
      grip.style.top = top + 'px';
      grip.style.left = gripLeft + 'px';
      plus.hidden = false;
      plus.style.top = top + 'px';
      plus.style.left = (space - 60 >= min ? gripLeft - 30 : gripLeft + 30) + 'px';
    }
    function down(e: PointerEvent) {
      if (!active || e.button !== 0) return;
      const id = idOf(active);
      if (!id) return;
      e.preventDefault();
      pin();
      clicked.current = '';
      grip.setPointerCapture(e.pointerId);
      drag = { id, x: e.clientX, y: e.clientY };
      document.body.style.userSelect = 'none';
    }
    function track(e: PointerEvent) {
      if (!drag) return;
      if (!active || Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 5) return clear();
      const bounds = active.getBoundingClientRect();
      const gutter = Math.abs(e.clientX - drag.x) < 32 || e.clientX < bounds.left;
      const px = gutter ? bounds.left + Math.min(12, bounds.width / 2) : e.clientX;
      let item = block(document.elementFromPoint(px, e.clientY));
      const parent = active.parentElement;
      if (!item && parent && px >= bounds.left && px <= bounds.right) {
        const rows = parent.children;
        let lo = 0,
          hi = rows.length;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (rows[mid]!.getBoundingClientRect().bottom < e.clientY) lo = mid + 1;
          else hi = mid;
        }
        const next = rows[lo],
          prev = rows[lo - 1];
        item = block(
          prev &&
            (!next ||
              e.clientY - prev.getBoundingClientRect().bottom < next.getBoundingClientRect().top - e.clientY)
            ? prev
            : (next ?? null),
        );
      }
      if (!item) return clear();
      const r = item.getBoundingClientRect();
      const edge =
        !gutter &&
        item.parentElement === root &&
        !item.hasAttribute('data-columns') &&
        !active.hasAttribute('data-columns')
          ? Math.min(64, r.width * 0.14)
          : 0;
      side =
        item !== active && edge && px < r.left + edge
          ? 'left'
          : item !== active && edge && px > r.right - edge
            ? 'right'
            : gutter && item !== active && item.parentElement === parent
              ? r.top < bounds.top
                ? 'before'
                : 'after'
              : e.clientY < r.top + r.height / 2
                ? 'before'
                : 'after';
      targetId = idOf(item);
      const delta = e.clientX - drag.x;
      show(item, indent(+(item.dataset.indent ?? 0) + (Math.abs(delta) > 14 ? Math.round(delta / 24) : 0)));
    }
    function up(e: PointerEvent) {
      if (!drag) return;
      const { id, x, y } = drag;
      track(e);
      const dest = targetId;
      if (Math.hypot(e.clientX - x, e.clientY - y) < 5) {
        clear();
        drag = undefined;
        document.body.style.removeProperty('user-select');
        clicked.current = id;
        return;
      }
      stop();
      if (dest && dest !== id) move(editor, id, dest, side);
      else if (dest === id && Math.abs(e.clientX - x) > 14)
        adjust(editor, id, Math.round((e.clientX - x) / 24));
    }
    function keys(e: KeyboardEvent) {
      if (!active) return;
      const id = idOf(active);
      if (!id) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        adjust(editor, id, e.key === 'ArrowRight' ? 1 : -1);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = e.key === 'ArrowUp' ? active.previousElementSibling : active.nextElementSibling;
        if (next instanceof HTMLElement) {
          const other = idOf(next);
          if (other) move(editor, id, other, e.key === 'ArrowUp' ? 'before' : 'after');
        }
      }
    }
    function leave() {
      pin();
      hideTimer = window.setTimeout(() => {
        if (
          !drag &&
          !opened.current &&
          !picking.current &&
          !grip.matches(':hover,:focus-visible') &&
          !plus.matches(':hover,:focus-visible')
        ) {
          grip.hidden = true;
          plus.hidden = true;
        }
      }, 350);
    }
    function focusBlock() {
      if (
        opened.current ||
        drag ||
        !editor.isFocused ||
        !editor.state.doc.childCount ||
        editor.state.selection.$from.depth === 0
      )
        return;
      const dom = editor.view.nodeDOM(editor.state.selection.$from.before(1));
      if (dom instanceof HTMLElement) hover({ target: dom } as unknown as PointerEvent);
    }
    function dismissMenu() {
      if (opened.current) close();
    }
    editor.on('selectionUpdate', dismissMenu);
    function invalidate() {
      if (drag) stop();
      dismissMenu();
    }
    editor.on('update', invalidate);
    grip.addEventListener('pointerenter', pin);
    window.addEventListener('blur', cancelDrag);
    function cancelDrag() {
      if (drag) stop();
    }
    editor.on('selectionUpdate', focusBlock);

    function cancel(e: KeyboardEvent) {
      if (drag && e.key === 'Escape') stop();
    }
    document.addEventListener('keydown', cancel);
    function outside(e: PointerEvent) {
      if (!opened.current) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (grip.contains(target) || target.closest('[data-block-menu]')) return;
      close();
      clearNodeSelection();
    }
    document.addEventListener('pointerdown', outside, true);
    host.addEventListener('pointermove', hover);
    host.addEventListener('pointerleave', leave);
    grip.addEventListener('pointerdown', down);
    grip.addEventListener('pointermove', track);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', stop);
    grip.addEventListener('keydown', keys);
    plus.addEventListener('pointerenter', pin);
    return () => {
      host.removeEventListener('pointermove', hover);
      host.removeEventListener('pointerleave', leave);
      grip.removeEventListener('pointerdown', down);
      grip.removeEventListener('pointermove', track);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', stop);
      grip.removeEventListener('keydown', keys);
      editor.off('selectionUpdate', dismissMenu);
      editor.off('update', invalidate);
      grip.removeEventListener('pointerenter', pin);
      plus.removeEventListener('pointerenter', pin);
      window.removeEventListener('blur', cancelDrag);
      pin();
      editor.off('selectionUpdate', focusBlock);
      document.removeEventListener('keydown', cancel);
      document.removeEventListener('pointerdown', outside, true);
      clear();
      if (drag) stop();
    };
  }, [editor]);
  return (
    <>
      <button
        ref={plusRef}
        hidden
        type="button"
        aria-label="在下方插入内容块"
        title="在下方插入内容块"
        className={styles.addBlock}
        onClick={() => {
          if (target.current) picker.open(plusRef.current!, blockCommands(editor, boards));
        }}
      >
        <Plus size={16} />
      </button>
      <Menu
        trapFocus={false}
        returnFocus={false}
        clickOutsideEvents={['mousedown', 'touchstart']}
        opened={!!selected}
      onChange={(v) => {
        if (!v) {
          close();
          clearNodeSelection();
        }
        else if (clicked.current) {
          const pos = position(editor, clicked.current);
          if (pos < 0) return;
          editor.commands.setNodeSelection(pos);
          editor.view.focus();
          opened.current = true;
          select(clicked.current);
        }
      }}
      position="bottom-start"
      width={192}
      shadow="md"
    >
      <Menu.Target>
        <button
          ref={ref}
          hidden
          type="button"
          aria-label="拖动内容块"
          title="点击选中块 · Delete 删除 · Alt+A 扩选 · 上下移动 · 水平拖动缩进 · 拖到另一块左右边缘分栏"
          className={styles.grip}
        >
          <GripVertical size={16} />
        </button>
      </Menu.Target>
      <Menu.Dropdown data-block-menu="">
        <Menu.Item onClick={() => commentOn(editor, selected)}>批注内容块</Menu.Item>
        <Menu.Item leftSection={<Minus size={16} />} onClick={insertDivider}>在下方插入分割线</Menu.Item>
        <Menu.Divider />
        <Menu.Item onClick={() => step(-1)}>上移</Menu.Item>
        <Menu.Item onClick={() => step(1)}>下移</Menu.Item>
        <Menu.Item onClick={() => adjust(editor, selected, 1)}>增加缩进</Menu.Item>
        <Menu.Item onClick={() => adjust(editor, selected, -1)}>减少缩进</Menu.Item>
        {inColumns && <Menu.Item onClick={singleColumn}>合并为单栏</Menu.Item>}
      </Menu.Dropdown>
      </Menu>
      {picker.panel}
    </>
  );
}
