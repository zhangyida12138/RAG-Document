import { localMedia } from './localMedia.ts';
import { imageAttrs, isInlineImageSrc } from './mediaHtml.ts';
import { CellSelection, deleteRow, deleteColumn } from '@tiptap/pm/tables';
import { TableKit } from '@tiptap/extension-table';
import type { Transaction } from '@tiptap/pm/state';
import { Extension, Mark, Node } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';
import { AllSelection, NodeSelection, Plugin, TextSelection } from '@tiptap/pm/state';
import { blockTypes } from '@ragdoc/contracts';
import { isChangeOrigin } from '@tiptap/extension-collaboration';

export const indent = (value: number) => Math.max(0, Math.min(6, Math.round(Number(value) || 0)));
export const columns = Node.create({
  name: 'columns',
  group: 'block',
  content: 'column{2}',
  isolating: true,
  parseHTML: () => [{ tag: 'div[data-columns]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-columns': '' }, 0],
  renderMarkdown: (node, helpers) => helpers.renderChildren(node.content ?? [], '\n\n'),
});
export const column = Node.create({
  name: 'column',
  content: 'block+',
  isolating: true,
  parseHTML: () => [{ tag: 'div[data-column]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', { ...HTMLAttributes, 'data-column': '' }, 0],
  renderMarkdown: (node, helpers) => helpers.renderChildren(node.content ?? [], '\n\n'),
});
export const layout = Extension.create({
  name: 'layout',
  addGlobalAttributes: () => [
    {
      types: ['tableRow'],
      attributes: {
        rowHeight: {
          default: null,
          keepOnSplit: false,
          parseHTML: (el) => Number(el.getAttribute('data-row-height')) || null,
          renderHTML: (attrs) =>
            Number.isFinite(attrs.rowHeight)
              ? {
                  'data-row-height': attrs.rowHeight,
                  style: 'height:' + Math.max(40, Math.min(3000, attrs.rowHeight)) + 'px',
                }
              : {},
        },
      },
    },
    {
      types: blockTypes,
      attributes: {
        blockId: {
          default: null,
          keepOnSplit: false,
          parseHTML: () => null,
          renderHTML: (attrs) => ({ 'data-block-id': attrs.blockId }),
        },
        indent: {
          default: 0,
          parseHTML: (el) => indent(Number(el.getAttribute('data-indent'))),
          renderHTML: (attrs) =>
            attrs.indent
              ? {
                  'data-indent': indent(attrs.indent),
                  style: 'margin-inline-start:' + indent(attrs.indent) * 24 + 'px',
                }
              : {},
        },
      },
    },
  ],
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction: (transactions, _, state) => {
          if (!this.editor.options.editable || !transactions.some((t) => t.docChanged && !isChangeOrigin(t)))
            return null;
          const used = new Set<string>(),
            tr = state.tr;
          state.doc.descendants((node, pos) => {
            if (!blockTypes.includes(node.type.name)) return;
            let id = node.attrs.blockId;
            if (!id || used.has(id)) {
              id = crypto.randomUUID();
              tr.setNodeAttribute(pos, 'blockId', id);
            }
            used.add(id);
          });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});
export const layoutExtensions = [
  // Keep explicit plain text plain when auto-linking runs on the next space or Enter.
  Mark.create({
    name: 'plainUrl',
    inclusive: false,
    excludes: 'link',
    parseHTML: () => [{ tag: 'span[data-plain-url]' }],
    renderHTML: () => ['span', { 'data-plain-url': '' }, 0],
    renderMarkdown: (node, helpers) => helpers.renderChildren(node.content ?? []),
  }),
  localMedia,
  Node.create({
    name: 'image', inline: true, group: 'inline', atom: true,
    addAttributes: () => ({ src: { default: '' }, alt: { default: '' } }),
    parseHTML: () => [{ tag: 'img', getAttrs: element => imageAttrs(element) }],
    parseMarkdown: token => ({ type: 'image', attrs: { src: token.href, alt: token.text ?? '' } }),
    renderMarkdown: node => '![' + String(node.attrs?.alt ?? '').replaceAll(']', '\\]') + '](' + node.attrs?.src + ')',
    renderHTML: ({ node }) => {
      const { src, alt } = node.attrs;
      if (typeof src !== 'string' || !isInlineImageSrc(src)) return ['span', '图片无效'];
      return ['img', { src, alt: String(alt), style: 'max-width:100%;height:auto' }];
    },
  }),
  layout,
  columns,
  column,
  TableKit.configure({ table: { renderWrapper: true, cellMinWidth: 60 } }),
];

// Unwrap the surviving column before ProseMirror fills the empty one with a paragraph.
export function unwrapLastColumn(tr: Transaction, pos: number) {
  const at = tr.doc.resolve(pos);
  if (at.parent.type.name !== 'column' || at.parent.childCount !== 1 || at.node(-1).type.name !== 'columns')
    return false;
  const other = at.node(-1).child(1 - at.index(-1));
  tr.replaceWith(at.before(-1), at.after(-1), other.content);
  return true;
}

export function selectShortcut(e: KeyboardEvent) {
  return (
    !e.isComposing && !e.shiftKey && !e.altKey && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a'
  );
}

export function blockKeys(view: EditorView, e: KeyboardEvent) {
  if (view.editable && e.key === 'Enter' && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing && !view.composing) {
    const {selection, schema, tr} = view.state;
    const head = selection.$head;
    for(let d=1;d<=head.depth;d++){
      if(!['table','codeBlock'].includes(head.node(d).type.name)) continue;
      const pos=head.after(d);
      if(tr.doc.nodeAt(pos)?.type.name!=='paragraph') tr.insert(pos,schema.nodes.paragraph!.create());
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc,pos+1)).setStoredMarks([]).scrollIntoView());
      return true;
    }
  }
  const expand = selectShortcut(e);
  if (!expand && (e.isComposing || e.ctrlKey || e.metaKey || e.shiftKey)) return false;
  const { selection, tr, doc } = view.state;
  if (
    view.editable &&
    !e.altKey &&
    selection instanceof CellSelection &&
    (e.key === 'Delete' || e.key === 'Backspace')
  ) {
    const row = selection.isRowSelection(),
      col = selection.isColSelection();
    if (row || col) {
      if (!e.repeat && row !== col)
        (row ? deleteRow : deleteColumn)(view.state, (next) => {
          if (next.selection instanceof CellSelection)
            next.setSelection(TextSelection.near(next.selection.$headCell));
          view.dispatch(next.scrollIntoView());
        });
      return true;
    }
  }
  if (
    view.editable &&
    !e.altKey &&
    e.key === 'Enter' &&
    selection instanceof TextSelection &&
    selection.empty
  ) {
    const { $from } = selection;
    const { paragraph, listItem, orderedList } = view.state.schema.nodes;
    if ($from.parent.type === paragraph && listItem && orderedList) {
      const inItem = $from.depth >= 3 && $from.node(-1).type === listItem;
      if (
        inItem &&
        $from.node(-2).type === orderedList &&
        !$from.parent.content.size &&
        $from.node(-1).childCount === 1
      ) {
        // Keep an empty item and continue numbering. Backspace still exits the list.
        const at = $from.after(-1);
        tr.insert(at, listItem.createAndFill()!);
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView());
        return true;
      }
      const marker = /^([1-9]\d{0,8})\.[ \t]*$/.exec($from.parent.textContent);
      if (
        !inItem &&
        marker &&
        $from.parentOffset === $from.parent.content.size &&
        $from.parent.childCount === 1 &&
        $from.parent.firstChild?.isText
      ) {
        const at = $from.before();
        const first = listItem.createAndFill()!;
        const list = orderedList.create({ start: Number(marker[1]) }, [first, listItem.createAndFill()!]);
        if (!$from.node(-1).canReplaceWith($from.index(-1), $from.index(-1) + 1, orderedList)) return false;
        tr.replaceWith(at, $from.after(), list);
        view.dispatch(
          tr.setSelection(TextSelection.create(tr.doc, at + first.nodeSize + 3)).scrollIntoView(),
        );
        return true;
      }
    }
  }
  if (expand || (e.altKey && (e.code === 'KeyA' || e.key.toLowerCase() === 'a'))) {
    if (e.repeat || selection instanceof AllSelection) return true;
    const { $from, to } = selection;
    for (let depth = $from.depth; depth > 0; depth--) {
      const node = $from.node(depth);
      // A list item is the visible unit. Skip its paragraph and intermediate list wrappers.
      if (
        expand &&
        ['listItem', 'taskItem'].includes($from.node(depth - 1).type.name) &&
        ['paragraph', 'orderedList', 'bulletList', 'taskList'].includes(node.type.name)
      )
        continue;
      if (node.isBlock && NodeSelection.isSelectable(node) && $from.after(depth) >= to) {
        view.dispatch(tr.setSelection(NodeSelection.create(doc, $from.before(depth))).scrollIntoView());
        return true;
      }
    }
    view.dispatch(tr.setSelection(new AllSelection(doc)));
    return true;
  }
  if (
    view.editable &&
    !e.altKey &&
    (e.key === 'Backspace' || e.key === 'Delete') &&
    (selection instanceof AllSelection || (selection instanceof NodeSelection && selection.node.isBlock))
  ) {
    if (!e.repeat) {
      if (!(selection instanceof NodeSelection && unwrapLastColumn(tr, selection.from))) tr.deleteSelection();
      view.dispatch(tr.scrollIntoView());
    }
    return true;
  }
  return false;
}
