import { inlineBoard } from './boardNode.ts';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { getSchema } from '@tiptap/core';
import { NOTE_CONTENT_MAX_LENGTH } from '@ragdoc/contracts';

export async function parseFile(file: File) {
  if (!/\.md$/i.test(file.name) || file.size > 1024 * 1024) throw Error('请选择 1 MiB 以内的 .md 文件');
  const raw = new TextDecoder('utf-8', { fatal: true })
    .decode(await file.arrayBuffer())
    .replace(/\r\n?/g, '\n');
  if (raw.length > NOTE_CONTENT_MAX_LENGTH) throw Error('正文超过 20 万字符');
  const extensions = [inlineBoard, StarterKit, TaskItem.configure({ nested: true }), TaskList];
  const manager = new MarkdownManager({ extensions });
  // 禁止把外部 HTML、图片和未支持的块交给浏览器解释。
  let warning = '';
  let content = raw;
  if (/<[a-z/!]|!\[|^\s*\|.*\||\$\$|\]\((?!https?:\/\/)/im.test(raw)) {
    warning = '包含 HTML、图片、表格、公式或非网页链接，将整篇按纯文本导入以保留原文。';
  } else if (raw.trim()) {
    const json = manager.parse(raw);
    getSchema(extensions).nodeFromJSON(json).check();
    content = 'ragdoc:tiptap:1\n' + JSON.stringify(json);
  }
  if (content.length > NOTE_CONTENT_MAX_LENGTH || new Blob([JSON.stringify(content)]).size > 1047000)
    throw Error('转换后内容过大，请分篇导入');
  return { title: file.name.slice(0, -3), content, preview: raw.slice(0, 1400), warning };
}

export async function downloadDocuments(ids: string[]) {
  const { getNote } = await import('./api.ts');
  const { readDocument } = await import('./documentFormat.ts');
  const extensions = [inlineBoard, StarterKit, TaskItem.configure({ nested: true }), TaskList];
  const schema = getSchema(extensions);
  const manager = new MarkdownManager({ extensions });
  const files: Record<string, Uint8Array> = Object.create(null);
  const used = new Set<string>();
  for (const id of ids) {
    const saved = await getNote(id);
    if (saved.archivedAt || saved.content === 'ragdoc:canvas:1') throw Error('页面已归档或不支持 Markdown');
    const md = manager.serialize(readDocument(schema, saved.content).toJSON());
    const base =
      (saved.title
        .replace(/[^\p{L}\p{N} ._-]/gu, '_')
        .slice(0, 80)
        .trim() || '笔记') + (saved.revision ? '-v' + saved.revision : '');
    let name = base + '.md';
    for (let n = 2; used.has(name.toLowerCase()); n++) name = base + ' (' + n + ').md';
    used.add(name.toLowerCase());
    files[name] = new TextEncoder().encode(md);
  }
  const single = ids.length === 1;
  const name = single ? Object.keys(files)[0]! : '知识库.zip';
  let bytes: Uint8Array;
  if (single) bytes = files[name]!;
  else {
    const { zip } = await import('fflate');
    bytes = await new Promise<Uint8Array>((resolve, reject) =>
      zip(files, { level: 3 }, (err, result) => (err ? reject(err) : resolve(result))),
    );
  }
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: single ? 'text/markdown;charset=utf-8' : 'application/zip' }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
