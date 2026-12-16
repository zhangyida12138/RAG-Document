import assert from 'node:assert/strict';
import test from 'node:test';
import {
  imageAttrs,
  isInlineImageSrc,
  mediaAttrs,
  mediaIdFromSrc,
} from '../src/features/notes/mediaHtml.ts';

const MEDIA_ID = '11111111-2222-4333-8444-555555555555';
const WEBP = 'data:image/webp;base64,UklGRhIAAABXRUJQ';

const element = (attrs: Record<string, string>) => ({
  getAttribute: (name: string) => attrs[name] ?? null,
});

test('mediaIdFromSrc 只认 /api/media/<uuid>（含同源绝对地址）', () => {
  assert.equal(mediaIdFromSrc(`/api/media/${MEDIA_ID}`), MEDIA_ID);
  assert.equal(mediaIdFromSrc(`https://ragdoc.example/api/media/${MEDIA_ID}`), MEDIA_ID);
  assert.equal(mediaIdFromSrc('/api/media/not-a-uuid'), null);
  assert.equal(mediaIdFromSrc('https://cdn.example/a.png'), null);
  assert.equal(mediaIdFromSrc(WEBP), null);
  assert.equal(mediaIdFromSrc(''), null);
});

test('mediaAttrs 从 img/video/audio 还原 localMedia 属性，非本地媒体返回 false', () => {
  assert.deepEqual(mediaAttrs(element({ src: `/api/media/${MEDIA_ID}`, title: '图 1' }), 'image'), {
    id: MEDIA_ID,
    kind: 'image',
    name: '图 1',
  });
  assert.deepEqual(mediaAttrs(element({ src: `/api/media/${MEDIA_ID}`, alt: '封面' }), 'video'), {
    id: MEDIA_ID,
    kind: 'video',
    name: '封面',
  });
  assert.equal(mediaAttrs(element({ src: WEBP }), 'image'), false);
  assert.equal(mediaAttrs(element({ src: `/api/media/${MEDIA_ID}` }), 'unknown'), false);
});

test('imageAttrs 与 isInlineImageSrc 只接受 webp 无损 data URL，与渲染判定一致', () => {
  assert.equal(isInlineImageSrc(WEBP), true);
  assert.deepEqual(imageAttrs(element({ src: WEBP, alt: '图' })), { src: WEBP, alt: '图' });
  assert.equal(imageAttrs(element({ src: `/api/media/${MEDIA_ID}` })), false);
  assert.equal(isInlineImageSrc('data:image/png;base64,iVBOR'), false);
});
