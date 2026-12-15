import { test } from 'node:test';
import assert from 'node:assert/strict';
import { referenceUrl } from '@ragdoc/contracts';
import { metadata } from '../src/routes/linkPreview.ts';

test('只接受单条 HTTP(S) 链接', () => {
  for (const text of ['javascript:alert(1)', 'file:///foo', 'https://a:b@example.org/', 'https://a.test/ more'])
    assert.equal(referenceUrl(text), null);
  assert.equal(referenceUrl('https://example.org/a?x=1#b')?.hash, '#b');
});

test('解析网页标题和相对预览图地址', () => {
  const base = new URL('https://example.org/blog/');
  assert.deepEqual(metadata('<title>A &amp; B</title><meta content="cover.jpg" property="og:image">',base),
    {title:'A & B', image:'https://example.org/blog/cover.jpg'});
  assert.deepEqual(metadata('<title>A</title><meta property="og:title" content="B"><meta name="twitter:image" content="javascript:x">',base),
    {title:'B'});
});
