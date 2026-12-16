import assert from 'node:assert/strict';
import test from 'node:test';
import { COPY_LINK_WARNING, copyLinkAfterConfirm } from '../src/features/notes/copyLink.ts';

test('确认后先申请临时链接再写入剪贴板，并提示已复制', async () => {
  const written: string[] = [];
  let created = 0;
  const copied: string[] = [];
  const ok = await copyLinkAfterConfirm({
    confirmed: true,
    createLink: async () => {
      created += 1;
      return 'https://example.test/share/temp-token';
    },
    writeText: async (text) => {
      written.push(text);
    },
    onCopied: (link) => copied.push(link),
    onError: () => {
      throw new Error('不应触发错误回调');
    },
  });
  assert.equal(ok, true);
  assert.equal(created, 1);
  assert.deepEqual(written, ['https://example.test/share/temp-token']);
  assert.deepEqual(copied, ['https://example.test/share/temp-token']);
});

test('未确认时不请求后端也不写剪贴板', async () => {
  let created = 0;
  let written = 0;
  const ok = await copyLinkAfterConfirm({
    confirmed: false,
    createLink: async () => {
      created += 1;
      return 'https://example.test/share/temp-token';
    },
    writeText: async () => {
      written += 1;
    },
    onCopied: () => {
      throw new Error('不应触发成功回调');
    },
    onError: () => {
      throw new Error('不应触发错误回调');
    },
  });
  assert.equal(ok, false);
  assert.equal(created, 0);
  assert.equal(written, 0);
});

test('申请临时链接失败时提示错误且不写剪贴板', async () => {
  let written = 0;
  let errors = 0;
  let copied = 0;
  const ok = await copyLinkAfterConfirm({
    confirmed: true,
    createLink: async () => {
      throw new Error('network');
    },
    writeText: async () => {
      written += 1;
    },
    onCopied: () => {
      copied += 1;
    },
    onError: () => {
      errors += 1;
    },
  });
  assert.equal(ok, false);
  assert.equal(written, 0);
  assert.equal(copied, 0);
  assert.equal(errors, 1);
});

test('剪贴板写入失败时提示错误', async () => {
  let errors = 0;
  let copied = 0;
  const ok = await copyLinkAfterConfirm({
    confirmed: true,
    createLink: async () => 'https://example.test/share/temp-token',
    writeText: async () => {
      throw new Error('clipboard denied');
    },
    onCopied: () => {
      copied += 1;
    },
    onError: () => {
      errors += 1;
    },
  });
  assert.equal(ok, false);
  assert.equal(copied, 0);
  assert.equal(errors, 1);
});

test('确认弹窗文案说明临时链接有效期', () => {
  assert.match(COPY_LINK_WARNING, /10\s*分钟/);
});
