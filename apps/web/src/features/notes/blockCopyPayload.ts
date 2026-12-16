import type { Node as PMNode } from '@tiptap/pm/model';

/** 剪贴板 HTML 上携带画板快照的属性名（粘贴时据此还原完整画板内容）。 */
export const BOARD_PAYLOAD_ATTR = 'data-ragdoc-board';

export type BoardSnapshot = {
  shapes: Record<string, unknown>[];
  order?: string[];
  images?: Record<string, string>;
};

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function encodeBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += B64[a >> 2];
    out += B64[((a & 3) << 4) | ((b ?? 0) >> 4)];
    out += b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)];
    out += c === undefined ? '=' : B64[c & 63];
  }
  return out;
}

export function decodeBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]!);
    const b = B64.indexOf(clean[i + 1] ?? 'A');
    const c = clean[i + 2] ? B64.indexOf(clean[i + 2]!) : -1;
    const d = clean[i + 3] ? B64.indexOf(clean[i + 3]!) : -1;
    if (a < 0 || b < 0) continue;
    out.push((a << 2) | (b >> 4));
    if (c >= 0) out.push(((b & 15) << 4) | (c >> 2));
    if (c >= 0 && d >= 0) out.push(((c & 3) << 6) | d);
  }
  return Uint8Array.from(out);
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 画板快照 → 可放进 HTML 属性的 base64 payload（UTF-8 JSON）。 */
export function encodeBoardPayload(snapshot: BoardSnapshot): string {
  return encodeBase64(new TextEncoder().encode(JSON.stringify(snapshot)));
}

export function decodeBoardPayload(payload: string): BoardSnapshot | null {
  try {
    const parsed = JSON.parse(new TextDecoder().decode(decodeBase64(payload))) as unknown;
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as BoardSnapshot).shapes)) return null;
    return parsed as BoardSnapshot;
  } catch {
    return null;
  }
}

/** 从剪贴板 HTML 里读回画板快照；没有则返回 null。 */
export function readBoardPayloadFromHtml(html: string): BoardSnapshot | null {
  if (!html) return null;
  const match = new RegExp(`${BOARD_PAYLOAD_ATTR}\\s*=\\s*"([^"]+)"`).exec(html);
  return match ? decodeBoardPayload(match[1]!) : null;
}

/** 代码块整体复制：直接取节点文本生成 `<pre><code>`，不依赖节点视图 / 序列化器。 */
export function codeBlockClipboard(node: Pick<PMNode, 'textContent' | 'attrs'>): { html: string; text: string } {
  const text = node.textContent;
  const language = typeof node.attrs?.language === 'string' ? node.attrs.language.trim() : '';
  const cls = language ? ` class="language-${escapeHtml(language)}"` : '';
  return { html: `<pre><code${cls}>${escapeHtml(text)}</code></pre>`, text };
}

function shapeLabel(shape: Record<string, unknown>): string {
  const text = typeof shape.text === 'string' ? shape.text.trim() : '';
  if (text) return text;
  const type = typeof shape.type === 'string' ? shape.type : 'shape';
  return `[${type}]`;
}

export function boardText(snapshot: BoardSnapshot | null): string {
  const lines = ['〔画板〕'];
  if (snapshot?.shapes?.length) for (const shape of snapshot.shapes) lines.push(`- ${shapeLabel(shape)}`);
  else lines.push('- （画板暂无内容）');
  return lines.join('\n');
}

/** 画板整体复制：HTML（带完整快照属性，供本应用粘贴还原）+ 纯文本（供其它应用阅读）。 */
export function boardClipboard(snapshot: BoardSnapshot | null): { html: string; text: string } {
  const text = boardText(snapshot);
  const attr = snapshot ? ` ${BOARD_PAYLOAD_ATTR}="${encodeBoardPayload(snapshot)}"` : '';
  return { html: `<div${attr}><p>〔画板〕</p><pre>${escapeHtml(text)}</pre></div>`, text };
}
