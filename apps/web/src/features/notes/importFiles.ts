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
function wordBlocks(body: Element) {
  const children = (el: Element, name: string) => Array.from(el.children).filter(c => c.localName === name);
  function blocks(parent: Element): JSONContent[] {
    const result: JSONContent[] = [];
    for (const el of parent.children) {
      if (el.localName === 'tbl') {
        const rows = children(el, 'tr').map(row => children(row, 'tc'));
        const grid = table(rows.map(row => row.map(() => '')), false);
        rows.forEach((row, i) => row.forEach((cell, j) => {
          const content = blocks(cell);
          if (content.length) grid.content![i]!.content![j]!.content = content;
        }));
        result.push(grid);
        continue;
      }
      if (el.localName !== 'p') continue;
      const props = children(el, 'pPr')[0];
      const style = props?.getElementsByTagNameNS('*', 'pStyle')[0]?.getAttribute('w:val') ?? '';
      const level = /^(?:heading|标题|h)\s*([1-6])$/i.exec(style)?.[1];
      const block = paragraph('');
      if (level || style === 'Title') {
        block.type = 'heading';
        block.attrs = { level: Number(level ?? 1) };
      }
      for (const run of el.getElementsByTagNameNS('*', 'r')) {
        const marks: NonNullable<JSONContent['marks']> = [];
        const format = children(run, 'rPr')[0];
        for (const [tag, type] of Object.entries({ b:'bold', i:'italic', u:'underline', strike:'strike' })) {
          const flag = format && children(format, tag)[0];
          if (flag && !/^(0|false|none|off)$/.test(flag.getAttribute('w:val') ?? '')) marks.push({ type });
        }
        for (const child of run.children) {
          if (['br', 'cr'].includes(child.localName)) block.content!.push({ type:'hardBreak' });
          const text = child.localName === 'tab' ? '\t' : child.localName === 't' ? child.textContent : '';
          if (text) block.content!.push({ type:'text', text, marks });
        }
      }
      if (props?.getElementsByTagNameNS('*', 'numPr').length && !level) {
        if (result.at(-1)?.type !== 'bulletList') result.push({ type:'bulletList', content:[] });
        result.at(-1)!.content!.push({ type:'listItem', content:[block] });
      } else result.push(block);
    }
    return result;
  }
  return blocks(body);
}

export async function importContent(file: File, ext: string) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let raw = '',
    warning = '',
    blocks: JSONContent[] | undefined;
  if (ext === 'docx') {
    blocks = wordBlocks(await word(bytes));
    warning = '保留标题、常见文字样式和表格，编号列表转为项目符号。图片、批注、页眉页脚及复杂排版不会导入。';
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
    if (ext === 'html' || ext === 'htm')
      warning = '保留常见排版和表格，移除脚本、外部资源及网页样式。';
  }
  if (blocks) {
    if (!blocks.length) throw Error('未找到可导入的正文');
    const extract = (b: JSONContent): string =>
      b.text ?? (b.content ?? []).map(extract).join(b.type === 'tableRow' ? '\t' : '\n');
    raw = blocks.map(extract).join('\n');
  }
  return { raw, warning, blocks };
}
