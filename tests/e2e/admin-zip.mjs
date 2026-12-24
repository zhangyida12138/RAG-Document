import assert from 'node:assert/strict';
import { zipSync } from 'fflate';
import { CSRF_HEADER_NAME } from '@ragdoc/contracts';
import { createTestServer, TEST_PASSWORD } from '../../apps/server/test/helpers.ts';

const server = await createTestServer();
try {
  const headers = { [CSRF_HEADER_NAME]: await server.ensureCsrf() };
  const account = await server.request('/api/auth/register', {
    method: 'POST', headers, body: { email: 'zip@example.com', password: TEST_PASSWORD, displayName: '测试用户' },
  });
  assert.equal(account.status, 201);
  let admin = false;
  server.stores.mysql = { execute: async () => [[{ is_admin: admin, denied: [] }]] };
  const upload = body => fetch(server.baseUrl + '/api/import/unpack?format=zip&stream=1', {
    method: 'POST', body, headers: { ...headers, cookie: server.jar.header() },
  });
  const block = new Uint8Array(1024 * 1024);
  const files = Object.fromEntries(Array.from({ length: 33 }, (_, i) => [i + '.txt', block]));
  for (const level of [0, 1]) {
    const archive = zipSync(files, { level });
    admin = false;
    const denied = await upload(archive);
    assert.equal(denied.status, level ? 400 : 413);
    await denied.text();
    admin = true;
    const response = await upload(archive);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /ndjson/);
    let count = 0;
    let done = false;
    let pending = '';
    for await (const bytes of response.body) {
      const lines = (pending + Buffer.from(bytes).toString()).split('\n');
      pending = lines.pop();
      for (const line of lines) {
        const entry = JSON.parse(line);
        if (entry.done) done = true;
        else {
          assert.equal(Buffer.from(entry.data, 'base64').length, block.length);
          count++;
        }
      }
    }
    assert.equal(count, 33);
    assert.ok(done);
  }
  const tooMany = Object.fromEntries(Array.from({ length: 201 }, (_, i) => [i + '.txt', block.subarray(0, 1)]));
  const rejected = await upload(zipSync(tooMany));
  assert.equal(rejected.status, 400);
  assert.match(await rejected.text(), /200/);
  console.log('Admin and ordinary ZIP limits OK');
} finally {
  delete server.stores.mysql;
  await server.close();
}
