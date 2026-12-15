import { Node } from '@tiptap/core';
import { referenceId, referenceModes } from '@ragdoc/contracts';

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
      return referenceId.test(targetId) && mode ? { targetId, mode } : false;
    },
  }],
  renderHTML: ({ node }) => ['span', {
    'data-page-reference': node.attrs.targetId, 'data-mode': node.attrs.mode,
  }, '〔页面引用〕'],
  renderMarkdown: node => referenceId.test(node.attrs?.targetId)
    ? '[页面引用](' + location.origin + '/#' + node.attrs?.targetId + ')' : '〔页面引用〕',
});
