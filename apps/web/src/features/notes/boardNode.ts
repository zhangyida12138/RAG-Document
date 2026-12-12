import { Node } from '@tiptap/core';

export const inlineBoard = Node.create({
  name: 'inlineBoard',
  group: 'block',
  atom: true,
  addAttributes: () => ({ id: { default: null, rendered: false } }),
  renderHTML: () => ['div', '〔画板〕'],
  renderMarkdown: () => '〔画板〕',
});
