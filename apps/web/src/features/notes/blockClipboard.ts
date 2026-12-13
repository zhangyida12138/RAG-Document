import { Fragment, Slice } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { indent } from './layout.ts';

const lists = ['orderedList', 'bulletList', 'taskList'];
export function copyBlocks(slice: Slice, view: EditorView) {
  const { selection, doc } = view.state;
  const { $from, $to } = selection;

  const single = selection instanceof NodeSelection;
  if (!single && !(selection instanceof TextSelection)) return slice;
  if (!single && ($from.parentOffset !== 0 || $to.parentOffset !== $to.parent.content.size)) return slice;
  // A range ending inside a descendant shares a listItem, not the list itself.
  // Start at the first selected item's list and trim the last branch at the selection.
  const rangeInList =
    !single &&
    $from.depth >= 3 &&
    lists.includes($from.node(-2).type.name) &&
    $from.index(-1) === 0 &&
    $from.sharedDepth($to.pos) >= $from.depth - 2;
  const depth = rangeInList ? $from.depth - 2 : $from.sharedDepth($to.pos);
  const parent = $from.node(depth);
  if (!single && $from.depth === 1 && $to.depth === 1 && !$from.sameParent($to)) {
    const blocks = doc.slice($from.before(), $to.after());
    if (blocks.content.content.some((n) => n.attrs.indent)) return blocks;
  }
  // A closed slice keeps the paragraph's indent when the destination is empty.
  if (
    !single &&
    !rangeInList &&
    $from.sameParent($to) &&
    $from.parent.attrs.indent &&
    $from.parent.isTextblock
  )
    return new Slice(Fragment.from($from.parent), 0, 0);
  const wholeList = single && lists.includes(selection.node.type.name);
  if (!wholeList && !lists.includes(parent.type.name)) return slice;
  if (!single && !rangeInList) return slice;
  const list = wholeList ? selection.node : parent;
  const first = wholeList ? 0 : $from.index(depth);
  const content = wholeList
    ? list.content
    : single
      ? Fragment.from(selection.node)
      : doc.slice($from.before(-1), $to.after()).content;
  if (!list.type.validContent(content)) return slice;
  let level = 0,
    ordered = 0;
  for (let i = 1; i <= (wholeList ? depth : depth - 1); i++) {
    const ancestor = $from.node(i);
    if (lists.includes(ancestor.type.name)) level++;
    if (ancestor.type.name === 'orderedList')
      ordered += ancestor.attrs.type === 'a' ? 2 : ancestor.attrs.type === 'i' ? 3 : 1;
  }
  const attrs: Record<string, unknown> = {
    ...list.attrs,
    blockId: null,
    indent: indent(level + Number(list.attrs.indent)),
  };
  if (list.type.name === 'orderedList') {
    attrs.start = Number(list.attrs.start) + first;
    attrs.type = list.attrs.type || (ordered >= 2 ? 'i' : ordered === 1 ? 'a' : null);
  }
  return new Slice(Fragment.from(list.type.create(attrs, content)), 0, 0);
}

export function pasteBlocks(view: EditorView, event: ClipboardEvent, slice: Slice) {
  if (
    !view.editable ||
    slice.openStart ||
    slice.openEnd ||
    slice.content.childCount !== 1 ||
    !event.clipboardData?.getData('text/html').includes('data-pm-slice')
  )
    return false;
  const list = slice.content.firstChild!;
  if (!lists.includes(list.type.name)) return false;
  const { selection, tr } = view.state;
  const { $from } = selection;
  let from: number, to: number;
  if (selection instanceof NodeSelection && $from.parent.type === list.type) {
    from = selection.from;
    to = selection.to;
  } else if (
    selection instanceof TextSelection &&
    !selection.empty &&
    $from.depth >= 3 &&
    $from.node(-2).type === list.type &&
    $from.sameParent(selection.$to) &&
    $from.parentOffset === 0 &&
    selection.$to.parentOffset === $from.parent.content.size &&
    $from.node(-1).childCount === 1
  ) {
    from = $from.before(-1);
    to = $from.after(-1);
  } else if (selection.empty && $from.depth >= 3 && $from.node(-2).type === list.type) {
    const empty = !$from.parent.content.size && $from.node(-1).childCount === 1;
    const before = $from.parentOffset === 0 && $from.index(-1) === 0;
    from = before ? $from.before(-1) : $from.after(-1);
    to = empty ? $from.after(-1) : from;
  } else return false;
  // Insert siblings directly. Keep the caret on the last pasted parent, not its deepest child.
  tr.replaceWith(from, to, list.content);
  const last = list.lastChild!;
  const end = from + list.content.size - last.nodeSize + 2 + last.firstChild!.content.size;
  tr.setSelection(TextSelection.create(tr.doc, end));
  view.dispatch(tr.setMeta('paste', true).setMeta('uiEvent', 'paste').scrollIntoView());
  return true;
}
