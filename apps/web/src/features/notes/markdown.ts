import { MARKDOWN_PREFIX } from '@ragdoc/contracts';
import { DOMParser as PMParser, DOMSerializer } from '@tiptap/pm/model';
import { TextStyle, Color, FontFamily } from '@tiptap/extension-text-style';
import { pack, type Format } from './archives.ts';
import { importContent } from './importFiles.ts';
import { layoutExtensions } from './layout.ts';
import { inlineBoard } from './boardNode.ts';
import { pageReference } from './referenceNode.ts';
import { MarkdownManager } from '@tiptap/markdown';
import StarterKit from '@tiptap/starter-kit';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import { getSchema, type JSONContent } from '@tiptap/core';
import { NOTE_CONTENT_MAX_LENGTH, NOTE_IMAGE_MAX_LENGTH, validateCreateNote } from '@ragdoc/contracts';

const extensions = [
  ...layoutExtensions,
  inlineBoard,
  pageReference,
  StarterKit, TextStyle, Color, FontFamily,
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

function encodeDocument(json: JSONContent) {
  try {
    normalizeLists(json);
    schema.nodeFromJSON(json).check();
    return 'ragdoc:tiptap:1\n' + JSON.stringify(json);
  } catch {
    throw Error('无法识别文档结构，请检查列表和表格格式，或另存为 TXT 后导入。');
  }
}

function imagePath(name: string, href: string) {
  const path = decodeURIComponent(href.split(/[?#]/)[0]!).replaceAll('\\', '/');
  if (/^(\/|[a-z]+:)/i.test(path)) throw Error('仅支持压缩包内的相对图片路径：' + href);
  const parts = name.split('/').slice(0, -1).filter(p => p && p !== '.');
  for (const part of path.split('/')) {
    if (part === '..') {
      if (!parts.pop()) throw Error('图片超出压缩包目录：' + href);
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function parseHTML(html: string, markdown = false): JSONContent {
  const template = document.createElement('template');
  template.innerHTML = html;
  const root = template.content;
  root.querySelectorAll('script,style,iframe,noscript,object,svg,math,template,head,title').forEach(n => n.remove());
  for (const el of root.querySelectorAll('*')) {
    if (el.localName === 'img') {
      if (!markdown) {
        el.replaceWith('〔图片：' + (el.getAttribute('alt') || '未嵌入') + '〕');
        continue;
      }
      const src = el.getAttribute('src') ?? '';
      const alt = el.getAttribute('alt') ?? '';
      for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
      el.setAttribute('data-src', src);
      el.setAttribute('alt', alt);
      continue;
    }
    const language = el.localName === 'code' && el.parentElement?.localName === 'pre'
      ? /^language-([\w.+#-]+)(?:\s|$)/.exec(el.className)?.[1] : undefined;
    const href = el.localName === 'a' && el.getAttribute('href');
    for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
    if (language) el.className = 'language-' + language;
    if (href && /^https?:\/\//i.test(href)) el.setAttribute('href', href);
  }
  for (const table of root.querySelectorAll('table')) {
    if (table.querySelectorAll('td,th').length > 5000 || Array.from(table.rows).some(row => row.cells.length > 100))
      throw Error('表格过大，请拆分为每表不超过 100 列、5000 个单元格');
  }
  return new PMParser(schema, [
    { tag:'img[data-src]', node:'image', getAttrs: el => ({ src:el.getAttribute('data-src'), alt:el.getAttribute('alt') }) },
    ...PMParser.fromSchema(schema).rules,
  ]).parse(root).toJSON();
}

// Some exporters keep physical line breaks inside pipe-delimited cells.
function joinTableLines(raw: string) {
  const lines = raw.split('\n');
  const result: string[] = [];
  let fence = '';
  let inTable = false;
  rows: for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (fence) {
      if (trimmed.startsWith(fence) && [...trimmed].every(c => c === fence[0])) fence = '';
    } else {
      fence = /^(~{3,}|`{3,})/.exec(trimmed)?.[1] ?? '';
      if (!trimmed.startsWith('|')) inTable = false;
      else if (/^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(lines[i + 1] ?? '')) inTable = true;
      else if (inTable && !trimmed.endsWith('|')) {
        let end = i;
        while (end + 1 < lines.length) {
          const next = lines[end + 1]!.trim();
          if (!next || /^(?:\||#{1,6}\s|[-*+]\s|`{3}|~{3})/.test(next)) break;
          end++;
          if (next.endsWith('|')) {
            result.push(line.trimEnd() + '<br>' + lines.slice(i + 1, end + 1).map(s => s.trim()).join('<br>'));
            i = end;
            continue rows;
          }
        }
      }
    }
    result.push(line);
  }
  return result.join('\n');
}

async function encodeMarkdown(raw: string, name: string, images?: Map<string, File>) {
  raw = joinTableLines(raw);
  const json = /<\/?[a-z][^>]*>/i.test(raw)
    ? parseHTML(await manager.instance.parse(raw), true)
    : manager.parse(raw);
  const nodes: JSONContent[] = [];
  function visit(node: JSONContent) {
    if (node.type === 'image') {
      if (images && !/^(?:[a-z]+:|\/)/i.test(node.attrs!.src)) nodes.push(node);
      else {
        node.type = 'text';
        node.text = '〔图片：' + (node.attrs!.alt || '未嵌入') + '〕';
        delete node.attrs;
      }
    }
    if (node.marks) node.marks = node.marks.filter(mark =>
      mark.type !== 'link' || /^https?:\/\//i.test(mark.attrs?.href));
    // Tiptap lifts standalone images out of their paragraph.
    if (node.content && !schema.nodes[node.type!]?.inlineContent) {
      node.content = node.content.map(child =>
        child.type === 'image' ? { type: 'paragraph', content: [child] } : child);
    }
    node.content?.forEach(visit);
  }
  visit(json);
  if (!images || !nodes.length) return encodeDocument(json);
  const { prepareImage } = await import('./boardModel.ts');
  // Account for Base64 padding and the data URL prefix. Carry unused bytes forward.
  let remaining = Math.floor((NOTE_IMAGE_MAX_LENGTH - 27 * nodes.length) * 0.75);
  let count = nodes.length;
  for (const node of nodes) {
    const attrs = node.attrs!;
    const path = imagePath(name, attrs.src);
    const file = images.get(path);
    if (!file) throw Error('未找到图片：' + path);
    try {
      const { bytes } = await prepareImage(file, Math.floor(remaining / count));
      remaining -= bytes.length;
      count--;
      let binary = '';
      for (const byte of bytes) binary += String.fromCharCode(byte);
      attrs.src = 'data:image/webp;base64,' + btoa(binary);
    } catch (error) {
      if (error instanceof DOMException) throw Error('浏览器无法解码图片：' + path);
      throw Error('图片压缩失败：' + path + ' · ' + (error as Error).message);
    }
  }
  return encodeDocument(json);
}

export async function parseFile(file: File, name = file.name, images?: Map<string, File>) {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  if (!/\.(md|markdown|txt|csv|tsv|html?|docx)$/i.test(file.name)) throw Error('暂不支持此文件格式');
  const limit = ext === 'docx' ? 10 : 1;
  if (file.size > limit * 1024 * 1024) throw Error('文件不能超过 ' + limit + ' MiB');
  const { raw, blocks, warning: notice } = await importContent(file, ext);
  if (raw.length > NOTE_CONTENT_MAX_LENGTH) throw Error('正文超过 20 万字符');
  let warning = notice;
  let content: string;
  if (blocks) content = encodeDocument({ type: 'doc', content: blocks });
  else if (ext === 'html' || ext === 'htm') content = encodeDocument(parseHTML(raw));
  else {
    content = await encodeMarkdown(raw, name, images);
    if (content.includes('〔图片：')) warning = '未嵌入的图片显示为文字说明。相对路径图片请和 Markdown 一起打包导入。';
  }
  if (!validateCreateNote({ content }).ok || new Blob([JSON.stringify(content)]).size > 1047000)
    throw Error('转换后内容过大，请分篇导入');
  return {
    title: file.name.slice(0, -ext.length - 1) || '未命名文档',
    content,
    preview(element: HTMLDivElement | null) {
      if (!element) return;
      const doc = schema.nodeFromJSON(JSON.parse(content.slice(content.indexOf('\n') + 1)));
      element.replaceChildren(DOMSerializer.fromSchema(schema).serializeFragment(doc.content));
    },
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
    const md = saved.content.startsWith(MARKDOWN_PREFIX) ? saved.content.slice(MARKDOWN_PREFIX.length) : manager.serialize(readDocument(schema, saved.content).toJSON());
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
