import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boardClipboard,
  boardText,
  codeBlockClipboard,
  decodeBase64,
  decodeBoardPayload,
  encodeBase64,
  encodeBoardPayload,
  escapeHtml,
  readBoardPayloadFromHtml,
  type BoardSnapshot,
} from '../src/features/notes/blockCopyPayload.ts';

test('codeBlockClipboard 保留全部文本并转义 HTML', () => {
  const { html, text } = codeBlockClipboard({
    textContent: 'const a = 1 < 2 && b > 0;\nconsole.log("<hi>");',
    attrs: { language: 'typescript' },
  } as never);
  assert.equal(text, 'const a = 1 < 2 && b > 0;\nconsole.log("<hi>");');
  assert.match(html, /^<pre><code class="language-typescript">/);
  assert.ok(html.includes('const a = 1 &lt; 2 &amp;&amp; b &gt; 0;'));
  assert.ok(html.includes('console.log(&quot;&lt;hi&gt;&quot;);'));
  assert.ok(html.endsWith('</code></pre>'));
});

test('boardClipboard 带完整快照，可在 HTML 中读回', () => {
  const snapshot: BoardSnapshot = {
    shapes: [
      { id: 's1', type: 'rect', text: '需求分析', x: 10, y: 20 },
      { id: 's2', type: 'circle', text: '', x: 30, y: 40 },
    ],
    order: ['s2', 's1'],
    images: { s2: 'AQID' },
  };
  const { html, text } = boardClipboard(snapshot);
  assert.ok(html.includes('data-ragdoc-board="'));
  assert.ok(text.includes('需求分析'));
  assert.ok(text.includes('[circle]'));
  const parsed = readBoardPayloadFromHtml(html);
  assert.deepEqual(parsed, snapshot);
});

test('readBoardPayloadFromHtml 对普通 HTML 返回 null', () => {
  assert.equal(readBoardPayloadFromHtml('<p>普通文本</p>'), null);
  assert.equal(readBoardPayloadFromHtml(''), null);
  assert.equal(decodeBoardPayload('!!!'), null);
});

test('base64 编解码可往返二进制与 UTF-8 快照', () => {
  const bytes = Uint8Array.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual(decodeBase64(encodeBase64(bytes)), bytes);
  const snapshot: BoardSnapshot = { shapes: [{ id: 'a', text: '中文画板' }] };
  assert.deepEqual(decodeBoardPayload(encodeBoardPayload(snapshot)), snapshot);
});

test('boardText 在空画板时给出占位说明', () => {
  assert.equal(boardText(null), '〔画板〕\n- （画板暂无内容）');
  assert.equal(escapeHtml('<a href="x">&'), '&lt;a href=&quot;x&quot;&gt;&amp;');
});
