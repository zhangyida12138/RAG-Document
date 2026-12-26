import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';

/**
 * 代码块默认通过 Node spec `marks: ''` 禁用全部行内 mark，
 * 导致代码块内选中文字时颜色 / 字体 / 粗体 / 斜体 / 删除线命令被 ProseMirror 拒绝。
 * 这里放开常用行内 mark：`textStyle` 承载颜色与字体，其余为强调样式。
 */
export const CODE_BLOCK_MARKS = 'bold italic strike textStyle';

import { renderCodeBlockMarkdown } from '@ragdoc/contracts';
export { renderCodeBlockMarkdown, type MarkdownCodeNode } from '@ragdoc/contracts';

/** 允许在代码块内使用行内格式（颜色、字体、斜体等）的代码块扩展。 */
export const MarkedCodeBlockLowlight = CodeBlockLowlight.extend({
  marks: CODE_BLOCK_MARKS,
  renderMarkdown: node => renderCodeBlockMarkdown(node),
});
