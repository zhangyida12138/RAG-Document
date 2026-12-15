import { lookup } from 'node:dns/promises';
import { get as http } from 'node:http';
import { get as https } from 'node:https';
import ipaddr from 'ipaddr.js';
import { Parser } from 'htmlparser2';
import { referenceUrl } from '@ragdoc/contracts';
import type { RequestContext } from '../http/context.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { policy, check } from '../security/access.ts';
import { requireSession } from './auth.ts';

type Metadata = { title?: string; image?: string };
export function metadata(html: string, base: URL): Metadata {
  let inTitle = false, title = '', social = '', image = '';
  const parser = new Parser({
    onopentag(tag, attrs) {
      if (tag === 'title') inTitle = true;
      if (tag !== 'meta') return;
      const key = (attrs.property || attrs.name || '').toLowerCase();
      if (key === 'og:title' || key === 'twitter:title') social ||= attrs.content || '';
      if (key === 'og:image' || key === 'twitter:image') image ||= attrs.content || '';
    },
    ontext(text) { if (inTitle) title += text; },
    onclosetag(tag) { if (tag === 'title') inTitle = false; },
  });
  parser.end(html);
  const result: Metadata = { title: (social.trim() || title.trim()).replace(/\s+/g, ' ').slice(0, 240) };
  if (image && URL.canParse(image, base)) {
    const url = referenceUrl(new URL(image, base).href);
    if (url?.protocol === 'https:' && !url.port) result.image = url.href;
  }
  return result;
}

// 每跳只连接已检查的公网 IPv4，保留原域名用于 Host 和证书验证。
async function load(url: URL, signal: AbortSignal, redirects = 3): Promise<Metadata> {
  if (url.port || signal.aborted) return {};
  const { address } = await lookup(url.hostname, { family: 4 });
  if (ipaddr.parse(address).range() !== 'unicast' || signal.aborted) return {};
  const get = url.protocol === 'https:' ? https : http;
  const res = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    get(url, {
      signal, agent: false, family: 4,
      lookup: (_name, _options, done) => done(null, address, 4),
      headers: { Accept: 'text/html', 'Accept-Encoding': 'identity' },
    }, resolve).on('error', reject);
  });
  try {
    if (redirects && res.headers.location && [301,302,303,307,308].includes(res.statusCode ?? 0)) {
      const next = referenceUrl(new URL(res.headers.location, url).href);
      return next ? load(next, signal, redirects - 1) : {};
    }
    if (res.statusCode !== 200 || !res.headers['content-type']?.includes('text/html')) return {};
    let html = '';
    res.setEncoding('utf8');
    for await (const chunk of res) {
      const start = Math.max(0, html.length - 7);
      html += chunk;
      if (html.length >= 196608 || /<\/head>/i.test(html.slice(start))) break;
    }
    return metadata(html, url);
  } finally { res.destroy(); }
}

let pending = 0;
export async function handleLinkPreview(ctx: RequestContext) {
  const { user } = await requireSession(ctx);
  check(await policy(ctx, user.id), 'read');
  const body = await readJsonBody(ctx.req, 16384) as { url?: unknown } | null;
  const url = referenceUrl(body?.url);
  if (!url || pending >= 12) return sendJson(ctx.res, 200, {});
  pending++;
  try {
    const result = await load(url, AbortSignal.timeout(7000)).catch(() => ({}));
    sendJson(ctx.res, 200, result);
  } finally { pending--; }
}
