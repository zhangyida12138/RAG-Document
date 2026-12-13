import { TextStyle, Color } from '@tiptap/extension-text-style';
import { pack, type Format } from './archives.ts';
import { importContent } from './importFiles.ts';
import { layoutExtensions } from './layout.ts';
import { inlineBoard } from './boardNode.ts';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { getSchema, type JSONContent } from '@tiptap/core';
import { NOTE_CONTENT_MAX_LENGTH } from '@ragdoc/contracts';

const extensions = [
  ...layoutExtensions,
  inlineBoard,
  StarterKit, TextStyle, Color,
  TaskItem.configure({ nested: true }),
  TaskList,
];
const schema = getSchema(extensions);
const manager = new MarkdownManager({ extensions });

// Markdown 允许空列表项和直接嵌套子列表，编辑器要求每一项以段落开头。
function normalizeLists(node: JSONContent) {
  if ((node.type === 'listItem' || node.type === 'taskItem') && node.content?.[0]?.type !== 'paragraph') {
    node.content = [{ type: 'paragraph' }, ...(node.content ?? [])];
  }
  node.content?.forEach(normalizeLists);
}

function encodeDocument(input: JSONContent | string) {
  try {
    const json = typeof input === 'string' ? manager.parse(input) : input;
    normalizeLists(json);
    schema.nodeFromJSON(json).check();
    return 'ragdoc:tiptap:1\n' + JSON.stringify(json);
  } catch {
    throw Error('无法识别文档结构，请检查列表和表格格式，或另存为 TXT 后导入。');
  }
}

export async function parseFile(file: File) {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!/\.(md|markdown|txt|csv|tsv|html?|docx)$/i.test(file.name)) throw Error('暂不支持此文件格式');
  const limit = ext === 'docx' ? 10 : 1;
  if (file.size > limit * 1024 * 1024) throw Error('文件不能超过 ' + limit + ' MiB');
  const { raw, blocks, warning: notice } = await importContent(file, ext);
  if (raw.length > NOTE_CONTENT_MAX_LENGTH) throw Error('正文超过 20 万字符');
  // 禁止把外部 HTML、图片和未支持的块交给浏览器解释。
  let warning = notice;
  let content = raw;
  if (blocks) {
    content = encodeDocument({ type: 'doc', content: blocks });
  } else if (/<[a-z/!]|!\[|\$\$|\]\((?!https?:\/\/)/im.test(raw)) {
    warning = '包含 HTML、图片、公式或非网页链接，将整篇按纯文本导入以保留原文。';
  } else if (raw.trim()) {
    content = encodeDocument(raw);
  }
  if (content.length > NOTE_CONTENT_MAX_LENGTH || new Blob([JSON.stringify(content)]).size > 1047000)
    throw Error('转换后内容过大，请分篇导入');
  return {
    title: file.name.slice(0, -ext.length - 1) || '未命名文档',
    content,
    preview: raw.slice(0, 1400),
    warning,
  };
}

export async function downloadDocuments(ids: string[], format: Format = 'auto') {
  const { getNote } = await import('./api.ts');
  const { readDocument } = await import('./documentFormat.ts');
  const files: Record<string, Uint8Array> = Object.create(null);
  const used = new Set<string>();
  for (const id of ids) {
    const saved = await getNote(id, true);
    if (saved.archivedAt || saved.content === 'ragdoc:canvas:1') throw Error('页面已归档或不支持 Markdown');
    const md = manager.serialize(readDocument(schema, saved.content).toJSON());
    const base =
      ((saved.name ?? saved.title)
        .replace(/[^\p{L}\p{N} ._-]/gu, '_')
        .slice(0, 80)
        .trim()
        .replace(/[. ]+$/, '')
        .replace(/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?=\.|$)/i, '_$1') || '笔记') +
      (saved.revision ? '-v' + saved.revision : '');
    let name = base + '.md';
    for (let n = 2; used.has(name.toLowerCase()); n++) name = base + ' (' + n + ').md';
    used.add(name.toLowerCase());
    files[name] = new TextEncoder().encode(md);
  }
  const { name, bytes, mime } = await pack(files, format);
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
