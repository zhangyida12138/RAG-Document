import { MARKDOWN_PREFIX, renderCodeBlockMarkdown } from '@ragdoc/contracts';
import { Node, type JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import CodeBlock from '@tiptap/extension-code-block';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { TableKit } from '@tiptap/extension-table';

const manager = new MarkdownManager({
  extensions: [
    StarterKit.configure({ codeBlock: false }),
    CodeBlock.extend({ renderMarkdown: renderCodeBlockMarkdown }),
    TableKit,
    TaskList,
    TaskItem.configure({ nested: true }),
    ...['columns', 'column'].map((name) =>
      Node.create({
        name,
        renderMarkdown: (node, helpers) => helpers.renderChildren(node.content ?? [], '\n\n'),
      }),
    ),
  ],
});
const rich = 'ragdoc:tiptap:1\n';
const placeholders = new Map([
  ['inlineBoard', '〔画板〕'],
  ['localMedia', '〔附件〕'],
  ['image', '〔图片〕'],
  ['pageReference', '〔引用〕'],
]);
const redact = (text: string) =>
  text
    .replace(/data:(?:image|video|audio)\/[^\s)"]+/gi, '〔媒体〕')
    .replace(/\/api\/media\/[^\s)"'<>]+/gi, '〔附件〕');

export function project(content: string, format: 'text' | 'markdown', includeBlocks = true) {
  // A malformed legacy document must not break search for the whole space.
  try {
    return render(content, format, includeBlocks);
  } catch {
    return { content: '', blocks: [], warning: 'invalid_content' };
  }
}

function render(content: string, format: 'text' | 'markdown', includeBlocks: boolean) {
  const blocks: { id: string; type: string; text: string }[] = [];
  if (content === 'ragdoc:canvas:1') return { content: '', blocks };
  let doc: JSONContent;
  if (content.startsWith(rich)) {
    doc = JSON.parse(content.slice(rich.length));
  } else {
    const markdown = content.startsWith(MARKDOWN_PREFIX);
    const value = redact(markdown ? content.slice(MARKDOWN_PREFIX.length) : content);
    if (!markdown || format === 'markdown') return { content: value, blocks };
    doc = manager.parse(value);
  }
  if (doc.type !== 'doc') throw Error('Invalid document');
  function visit(node: JSONContent): string {
    const type = node.type ?? '';
    if (type === 'text') {
      const value = redact(node.text ?? '');
      if (format === 'text') return value;
      node.text = value;
      node.marks = node.marks?.filter((m) =>
        ['bold', 'italic', 'strike', 'code', 'underline'].includes(m.type),
      );
      return node.text;
    }
    if (type === 'hardBreak') return '\n';
    const label = placeholders.get(type);
    const id = node.attrs?.blockId;
    const block =
      includeBlocks && typeof id === 'string' && /^[a-f0-9-]{36}$/i.test(id)
        ? { id, type, text: '' }
        : undefined;
    if (block) blocks.push(block);
    if (label) {
      if (block) block.text = label;
      if (format === 'text') return label;
      delete node.attrs;
      node.type = type === 'inlineBoard' ? 'paragraph' : 'text';
      if (node.type === 'text') node.text = label;
      else node.content = [{ type: 'text', text: label }];
      return label;
    }
    const separator = ['paragraph', 'heading', 'codeBlock'].includes(type)
      ? ''
      : type === 'tableRow'
        ? '\t'
        : '\n';
    const text = (node.content ?? []).map(visit).join(separator);
    if (block) block.text = text;
    return text;
  }
  const text = visit(doc);
  return { content: format === 'markdown' ? manager.serialize(doc) : text, blocks };
}
