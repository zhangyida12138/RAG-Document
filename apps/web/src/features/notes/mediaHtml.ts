import { mediaTypes, referenceId } from '@ragdoc/contracts';

/** 解析剪贴板 HTML 时用到的最小元素接口（浏览器 Element 与测试替身都满足）。 */
type HtmlAttrs = { getAttribute(name: string): string | null };

/** `src` 指向 `/api/media/<id>`（相对或同源绝对地址）时返回合法 id，否则返回 null。 */
export function mediaIdFromSrc(src: string): string | null {
  if (!src) return null;
  let path: string;
  try {
    path = new URL(src, 'http://localhost').pathname;
  } catch {
    return null;
  }
  const match = /^\/api\/media\/([^/]+)$/.exec(path);
  const id = match?.[1] ?? '';
  return referenceId.test(id) ? id : null;
}

/**
 * 从 `<img|video|audio src="/api/media/<id>">` 读回媒体块属性；
 * 不是可还原的本地媒体（`src` 不指向 /api/media/ 或 id 非法）返回 false，让后续规则接手。
 */
export function mediaAttrs(element: HtmlAttrs, kind: string) {
  const id = mediaIdFromSrc(element.getAttribute('src') ?? '');
  if (!id || !Object.hasOwn(mediaTypes, kind)) return false;
  const name = element.getAttribute('title') || element.getAttribute('aria-label') || element.getAttribute('alt') || '';
  return { id, kind, name };
}

/** 内联图片只接受 webp 无损 data URL，渲染与粘贴解析共用同一判定。 */
export function isInlineImageSrc(src: string) {
  return /^data:image\/webp;base64,UklGR[A-Za-z0-9+/]+=*$/.test(src);
}

/** 从 `<img>` 读回内联图片属性；不是可接受的 data 图返回 false。 */
export function imageAttrs(element: HtmlAttrs) {
  const src = element.getAttribute('src') ?? '';
  if (!isInlineImageSrc(src)) return false;
  return { src, alt: element.getAttribute('alt') ?? '' };
}
