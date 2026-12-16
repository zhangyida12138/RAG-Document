import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';

/**
 * 代码块默认通过 Node spec `marks: ''` 禁用全部行内 mark，
 * 导致代码块内选中文字时颜色 / 字体 / 粗体 / 斜体 / 删除线命令被 ProseMirror 拒绝。
 * 这里放开常用行内 mark：`textStyle` 承载颜色与字体，其余为强调样式。
 */
export const CODE_BLOCK_MARKS = 'bold italic strike textStyle';

export type MarkdownCodeNode = {
  attrs?: { language?: string | null };
  content?: { text?: string | null }[];
};

/** 代码块 Markdown 序列化：忽略行内 mark，只输出纯文本，避免代码围栏里混入 `**` 等标记。 */
export function renderCodeBlockMarkdown(node: MarkdownCodeNode) {
  const language = node.attrs?.language || '';
  const text = (node.content ?? []).map(child => child.text ?? '').join('');
  return `\`\`\`${language}\n${text}\n\`\`\``;
}

/** 允许在代码块内使用行内格式（颜色、字体、斜体等）的代码块扩展。 */
export const MarkedCodeBlockLowlight = CodeBlockLowlight.extend({
  marks: CODE_BLOCK_MARKS,
  renderMarkdown: node => renderCodeBlockMarkdown(node),
});
