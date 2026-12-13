import type { JSONContent } from '@tiptap/core';
const paragraph = (text: string): JSONContent => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});
function table(rows: string[][], header = true): JSONContent {
  const width = rows.reduce((n, row) => Math.max(n, row.length), 0);
  if (!width || width > 100 || width * rows.length > 5000)
    throw Error('表格为空或过大，请拆分为每表不超过 100 列、5000 个单元格');
  return {
    type: 'table',
    content: rows.map((row, i) => ({
      type: 'tableRow',
      content: Array.from({ length: width }, (_, j) => ({
        type: i === 0 && header ? 'tableHeader' : 'tableCell',
        content: (row[j] ?? '').split('\n').map(paragraph),
      })),
    })),
  };
}
function delimited(raw: string, sep: string) {
  const rows: string[][] = [];
  let row: string[] = [],
    value = '',
    quoted = false,
    closed = false;
  for (let i = 0; i <= raw.length; i++) {
    const c = raw[i];
    if (quoted) {
      if (c === undefined) throw Error('表格中有未闭合的双引号');
      if (c === '"') {
        if (raw[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else value += c;
    } else if (c === sep || c === '\n' || c === undefined) {
      if (c === undefined && !row.length && !value && !closed) break;
      row.push(value);
      value = '';
      closed = false;
      if (c !== sep) {
        rows.push(row);
        row = [];
      }
    } else if (closed) throw Error('表格的引号后有异常字符，请检查分隔符');
    else if (c === '"' && !value) quoted = true;
    else value += c;
  }
  return table(rows);
}
async function word(bytes: Uint8Array) {
  const { Unzip, UnzipInflate } = await import('fflate');
  let size = 0,
    done = false,
    found = false;
  const chunks: Uint8Array[] = [];
  try {
    const zip = new Unzip((file) => {
      if (file.name !== 'word/document.xml') return;
      if (found) throw Error();
      found = true;
      file.ondata = (err, chunk, final) => {
        if (err || (size += chunk.length) > 4194304) throw Error();
        chunks.push(chunk);
        done = final;
      };
      file.start();
    });
    zip.register(UnzipInflate);
    for (let i = 0; i < bytes.length && !done; i += 1024)
      zip.push(bytes.subarray(i, i + 1024), i + 1024 >= bytes.length);
    if (!done) throw Error();
    const out = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(out);
    if (/<!DOCTYPE/i.test(xml)) throw Error();
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const body = doc.getElementsByTagNameNS('*', 'body')[0];
    if (!body || body.namespaceURI?.includes('wordprocessingml') !== true) throw Error();
    return body;
  } catch {
    throw Error('无法读取 Word 文档，请使用未加密的 .docx，正文 XML 不超过 4 MiB');
  }
}
function structured(root: Element | DocumentFragment, docx: boolean) {
  const content: JSONContent[] = [];
  const text = (el: Element) =>
    docx
      ? Array.from(el.getElementsByTagNameNS('*', 't'), (n) => n.textContent).join('')
      : (el.textContent ?? '');
  const children = (el: Element, name: string) => Array.from(el.children).filter((c) => c.localName === name);
  function visit(el: Node) {
    if (el.nodeType === 3) {
      if (!docx && el.textContent?.trim()) content.push(paragraph(el.textContent.trim()));
      return;
    }
    if (!(el instanceof Element)) return;
    const tag = el.localName;
    if (['script', 'style', 'noscript', 'iframe', 'object', 'svg', 'template', 'head'].includes(tag)) return;
    if (tag === (docx ? 'tbl' : 'table')) {
      const rows = docx ? children(el, 'tr') : Array.from((el as HTMLTableElement).rows);
      if (rows.length)
        content.push(
          table(
            rows.map((r) =>
              Array.from(r.children)
                .filter((c) => ['tc', 'td', 'th'].includes(c.localName))
                .map(text),
            ),
            !docx && !!rows[0]?.querySelector('th'),
          ),
        );
      return;
    }
    if (tag === 'p' || (!docx && /^(h[1-6]|pre|li|blockquote)$/.test(tag))) {
      const t = text(el);
      const style = docx ? (el.getElementsByTagNameNS('*', 'pStyle')[0]?.getAttribute('w:val') ?? '') : tag;
      const level = /^(?:heading|标题|h)\s*([1-6])$/i.exec(style);
      const block = paragraph(t);
      if (level) {
        block.type = 'heading';
        block.attrs = { level: Number(level[1]) };
      }
      content.push(block);
      return;
    }
    for (const c of el.childNodes) visit(c);
  }
  for (const c of root.childNodes) visit(c);
  return content;
}
export async function importContent(file: File, ext: string) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let raw = '',
    warning = '',
    blocks: JSONContent[] | undefined;
  if (ext === 'docx') {
    blocks = structured(await word(bytes), true);
    warning = '保留正文、常见标题和基础表格。图片、批注、页眉页脚及复杂排版不会导入。';
  } else {
    try {
      raw = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r\n?/g, '\n');
    } catch {
      throw Error('请将文件另存为 UTF-8 编码后重试');
    }
    if (raw.includes('\0')) throw Error('请选择 UTF-8 文本文件');
    if (raw.length > 200000) throw Error('正文超过 20 万字符');
    if (ext === 'txt') blocks = raw.split('\n').map(paragraph);
    if (ext === 'csv' || ext === 'tsv') {
      blocks = [delimited(raw, ext === 'csv' ? ',' : '\t')];
      warning = '首行用作表头，所有单元格按文本导入。';
    }
    if (ext === 'html' || ext === 'htm') {
      const template = document.createElement('template');
      template.innerHTML = raw;
      template.content
        .querySelectorAll('script,style,iframe,noscript,object,svg,template')
        .forEach((n) => n.remove());
      template.content.querySelectorAll('br').forEach((n) => n.replaceWith('\n'));
      blocks = structured(template.content, false);
      warning = '提取正文、标题和基础表格。脚本、链接地址、图片及网页样式不会导入。';
    }
  }
  if (blocks) {
    if (!blocks.length) throw Error('未找到可导入的正文');
    const extract = (b: JSONContent): string =>
      b.text ?? (b.content ?? []).map(extract).join(b.type === 'tableRow' ? '\t' : '\n');
    raw = blocks.map(extract).join('\n');
  }
  return { raw, warning, blocks };
}
