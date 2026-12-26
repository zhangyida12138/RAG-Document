import test from 'node:test';
import assert from 'node:assert/strict';
import { postJson, requestJson } from '../src/api/http.ts';

test('concurrent searches share CSRF issuance, cancellation affects only the obsolete search', async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { value: { cookie: '' }, configurable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'document', original);
    else Reflect.deleteProperty(globalThis, 'document');
  });
  let issueCount = 0;
  const calls: string[] = [];
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => {
    release = resolve;
  });
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    if (path === '/api/auth/csrf') {
      issueCount++;
      await barrier;
      return Response.json({ csrfToken: 'in-flight' });
    }
    assert.equal(new Headers(init.headers).get('x-csrf-token'), 'in-flight');
    calls.push(String(init.body));
    return Response.json({ ok: true });
  });
  const old = new AbortController();
  const obsolete = postJson('/api/note-search', { q: 'old' }, undefined, old.signal);
  const current = postJson('/api/note-search', { q: 'new' });
  old.abort();
  release();
  await assert.rejects(obsolete, { name: 'AbortError' });
  assert.deepEqual(await current, { ok: true });
  assert.equal(issueCount, 1);
  assert.deepEqual(calls, ['{"q":"new"}']);
  await postJson('/api/note-search', { q: 'later' });
  assert.equal(issueCount, 2);
});

test('aborted requests stay distinguishable from offline errors', async (t) => {
  const controller = new AbortController();
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    assert.equal(init.signal, controller.signal);
    controller.abort();
    throw controller.signal.reason;
  });
  await assert.rejects(requestJson('/obsolete', { signal: controller.signal }), { name: 'AbortError' });
});
