import { Node } from '@tiptap/core';
import { referenceId, referenceModes, referenceUrl } from '@ragdoc/contracts';

import type { EditorView } from '@tiptap/pm/view';

export function linkTarget(text: string) {
  const url = referenceUrl(text.trim());
  if (!url) return null;
  const id = url.hash.slice(1);
  if (url.origin === location.origin && url.pathname === '/' && referenceId.test(id)) return id.toLowerCase();
  return url.href;
}

export function pasteReference(view: EditorView, event: ClipboardEvent) {
  const { selection, schema, tr } = view.state;
  if (!view.editable || selection.$from.parent.type.spec.code ||
      selection.$from.marks().some(mark => mark.type.spec.code) || event.clipboardData?.files.length) return false;
  const targetId = linkTarget(event.clipboardData?.getData('text/plain') ?? '');
  const type = schema.nodes.pageReference;
  if (!targetId || !type || !selection.$from.parent.inlineContent) return false;
  view.dispatch(tr.replaceSelectionWith(type.create({ targetId, mode: 'title' }), false).scrollIntoView());
  return true;
}

export const pageReference = Node.create({
  name: 'pageReference',
  inline: true,
  group: 'inline',
  atom: true,
  addAttributes: () => ({
    targetId: { default: '', rendered: false },
    mode: { default: 'title', rendered: false },
  }),
  parseHTML: () => [{
    tag: 'span[data-page-reference]',
    getAttrs: element => {
      const targetId = element.dataset.pageReference ?? '';
      const mode = referenceModes.find(value => value === element.dataset.mode);
      return (referenceId.test(targetId) || referenceUrl(targetId)) && mode ? { targetId, mode } : false;
    },
  }],
  renderHTML: ({ node }) => ['span', {
    'data-page-reference': node.attrs.targetId, 'data-mode': node.attrs.mode,
  }, '〔页面引用〕'],
  renderMarkdown: node => referenceId.test(node.attrs?.targetId)
    ? '[页面引用](' + location.origin + '/#' + node.attrs?.targetId + ')' : referenceUrl(node.attrs?.targetId)?.href ?? '〔页面引用〕',
});
