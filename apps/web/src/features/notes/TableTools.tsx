import { Menu, Portal } from '@mantine/core';
import type { Editor } from '@tiptap/react';
import { CellSelection, selectedRect, isInTable } from '@tiptap/pm/tables';
import { TextSelection } from '@tiptap/pm/state';
import { useState, useEffect } from 'react';
import {
  Rows3,
  Columns3,
  BetweenHorizontalStart,
  BetweenHorizontalEnd,
  BetweenVerticalStart,
  BetweenVerticalEnd,
  TableCellsMerge,
  TableCellsSplit,
  Trash2,
} from 'lucide-react';

export function TableTools({
  editor,
  host,
}: {
  editor: Editor;
  host: React.RefObject<HTMLDivElement | null>;
}) {
  const [point, setPoint] = useState<{ x: number; y: number; cell: number }>();
  useEffect(() => {
    const root = host.current!;
    function close() {
      setPoint(undefined);
    }
    function open(event: MouseEvent) {
      const cell = event.target instanceof Element ? event.target.closest('td,th') : null;
      if (!cell || !editor.isEditable || event.shiftKey) return;
      const { view, state } = editor;
      const inside = view.posAtDOM(cell, 0);
      const pos = state.doc.resolve(inside);
      if (pos.depth < 3 || pos.node(-2).type.name !== 'table') return;
      event.preventDefault();
      const sel = state.selection;
      let keep = false;
      if (sel instanceof CellSelection)
        sel.forEachCell((_, at) => {
          if (at === pos.before()) keep = true;
        });
      if (!keep) view.dispatch(state.tr.setSelection(TextSelection.near(pos)));
      view.focus();
      const r = cell.getBoundingClientRect();
      setPoint({ cell: pos.before(), x: event.clientX || r.left, y: event.clientY || r.bottom });
    }
    root.addEventListener('contextmenu', open);
    editor.on('update', close);
    editor.on('selectionUpdate', close);
    window.addEventListener('resize', close);
    return () => {
      root.removeEventListener('contextmenu', open);
      editor.off('update', close);
      editor.off('selectionUpdate', close);
      window.removeEventListener('resize', close);
    };
  }, [editor, host]);
  if (!point || !isInTable(editor.state)) return null;
  const r = selectedRect(editor.state);
  const anchor = editor.state.doc.resolve(point.cell);
  function select(row: boolean) {
    const selection = row ? CellSelection.rowSelection(anchor) : CellSelection.colSelection(anchor);
    editor.view.dispatch(editor.state.tr.setSelection(selection));
    editor.view.focus();
  }
  const split = editor.can().splitCell(),
    merge = editor.can().mergeCells();
  const rows = r.bottom - r.top,
    cols = r.right - r.left;
  return (
    <Portal>
      <Menu
        opened
        onChange={(v) => {
          if (!v) setPoint(undefined);
        }}
        position="bottom-start"
        offset={2}
        shadow="md"
        width={196}
        withinPortal={false}
        returnFocus={false}
        trapFocus={false}
        zIndex={350}
      >
        <Menu.Target>
          <span
            style={{
              position: 'fixed',
              left: point.x,
              top: point.y,
              width: 1,
              height: 1,
              pointerEvents: 'none',
            }}
          />
        </Menu.Target>
        <Menu.Dropdown
          onMouseDown={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
          style={{ maxHeight: '90dvh', overflowY: 'auto' }}
        >
          <Menu.Item leftSection={<Rows3 size={15} />} onClick={() => select(true)}>
            选择整行
          </Menu.Item>
          <Menu.Item leftSection={<Columns3 size={15} />} onClick={() => select(false)}>
            选择整列
          </Menu.Item>
          <Menu.Divider />
          <Menu.Item
            leftSection={<BetweenHorizontalStart size={15} />}
            onClick={() => editor.chain().focus().addRowBefore().run()}
          >
            在上方插入一行
          </Menu.Item>
          <Menu.Item
            leftSection={<BetweenHorizontalEnd size={15} />}
            onClick={() => editor.chain().focus().addRowAfter().run()}
          >
            在下方插入一行
          </Menu.Item>
          <Menu.Item
            leftSection={<BetweenVerticalStart size={15} />}
            onClick={() => editor.chain().focus().addColumnBefore().run()}
          >
            在左侧插入一列
          </Menu.Item>
          <Menu.Item
            leftSection={<BetweenVerticalEnd size={15} />}
            onClick={() => editor.chain().focus().addColumnAfter().run()}
          >
            在右侧插入一列
          </Menu.Item>
          {(merge || split) && <Menu.Divider />}
          {merge && (
            <Menu.Item
              leftSection={<TableCellsMerge size={15} />}
              onClick={() => editor.chain().focus().mergeCells().run()}
            >
              合并单元格
            </Menu.Item>
          )}
          {split && (
            <Menu.Item
              leftSection={<TableCellsSplit size={15} />}
              onClick={() => editor.chain().focus().splitCell().run()}
            >
              拆分单元格
            </Menu.Item>
          )}
          <Menu.Divider />
          <Menu.Item
            leftSection={<Trash2 size={15} />}
            color="red"
            disabled={rows === r.map.height}
            onClick={() => editor.chain().focus().deleteRow().run()}
          >
            {rows > 1 ? '删除 ' + rows + ' 行' : '删除行'}
          </Menu.Item>
          <Menu.Item
            leftSection={<Trash2 size={15} />}
            color="red"
            disabled={cols === r.map.width}
            onClick={() => editor.chain().focus().deleteColumn().run()}
          >
            {cols > 1 ? '删除 ' + cols + ' 列' : '删除列'}
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
    </Portal>
  );
}
