import * as Y from 'yjs';
import { referenceId, referenceUrl } from '@ragdoc/contracts';

export const EMPTY_BLOCK_EXCERPT = '无文字内容块';
export const LINK_FALLBACK = '【链接】';
export const BOARD_FALLBACK = '【画板】';
export const EXCERPT_MAX = 200;

/** 解析内部页面引用（文章 / 画板）的标题；无权访问或不存在时返回 null。 */
export type TitleLookup = (id: string) => Promise<{ title: string; board: boolean } | null>;

function clip(text: string): string {
  return Array.from(text.trim()).slice(0, EXCERPT_MAX).join('');
}

function attr(node: Y.XmlElement, name: string): string {
  const value = node.getAttribute(name);
  return typeof value === 'string' ? value.trim() : '';
}

function specialNode(node: Y.XmlElement): Y.XmlElement | null {
  if (node.nodeName === 'inlineBoard' || node.nodeName === 'pageReference') return node;
  for (const item of node.createTreeWalker(child =>
    child instanceof Y.XmlElement && (child.nodeName === 'inlineBoard' || child.nodeName === 'pageReference'))) {
    if (item instanceof Y.XmlElement) return item;
  }
  return null;
}

export function findBlock(snapshot: Buffer, block: string): Y.XmlElement | null {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, snapshot);
  const root = doc.getXmlFragment('default');
  const node = Array.from(root.createTreeWalker(item =>
    item instanceof Y.XmlElement && item.getAttribute('blockId') === block))[0];
  return node instanceof Y.XmlElement ? node : null;
}

/**
 * 生成批注引用文案：优先取内容块文本；链接（pageReference）取链接内容、
 * 画板（inlineBoard）取标题，缺失时分别兜底【链接】/【画板】。
 * 返回 null 表示内容块不存在。
 */
export async function blockExcerpt(snapshot: Buffer, block: string, lookupTitle?: TitleLookup): Promise<string | null> {
  const node = findBlock(snapshot, block);
  if (!node) return null;

  let text = '';
  for (const item of node.createTreeWalker(child => child instanceof Y.XmlText)) {
    if (item instanceof Y.XmlText) {
      text += item.toDelta().map((op: { insert?: unknown }) => (typeof op.insert === 'string' ? op.insert : '')).join('');
    }
    if (text.length >= EXCERPT_MAX) break;
  }
  const clipped = clip(text);
  if (clipped) return clipped;

  const special = specialNode(node);
  if (!special) return EMPTY_BLOCK_EXCERPT;

  if (special.nodeName === 'inlineBoard') {
    const title = attr(special, 'title') || attr(special, 'name');
    return clip(title) || BOARD_FALLBACK;
  }

  // pageReference：站外链接展示链接地址；站内引用查目标标题（画板用画板标题）
  const targetId = attr(special, 'targetId');
  const url = referenceUrl(targetId);
  if (url) return clip(url.href) || LINK_FALLBACK;
  if (referenceId.test(targetId)) {
    const target = lookupTitle ? await lookupTitle(targetId) : null;
    const title = clip(target?.title ?? '');
    if (target?.board) return title || BOARD_FALLBACK;
    return title || LINK_FALLBACK;
  }
  return LINK_FALLBACK;
}
