import assert from 'node:assert/strict';
import { preview } from 'vite';
import { databaseUrl } from '../../apps/server/src/config.ts';
import { createMysqlStores } from '../../apps/server/src/store/mysql.ts';
import { createTestServer } from '../../apps/server/test/helpers.ts';

const uri = databaseUrl(process.env);
assert(
  !process.env.DATABASE_URL && uri?.startsWith('mysql://ragdoc:') && new URL(uri).hostname === '127.0.0.1',
);
const origin = 'http://127.0.0.1:5196';
const backend = await createTestServer({
  stores: createMysqlStores(uri),
  config: { allowedOrigins: [origin] },
});
let web;
try {
  process.env.RAGDOC_SERVER_ORIGIN = backend.baseUrl;
  process.env.RAGDOC_TEST_PREVIEW = '1';
  web = await preview({ root: 'apps/web', preview: { host: '127.0.0.1', port: 5196, strictPort: true } });
  if (process.argv.includes('--perf')) await import('./performance.mjs');
  else await import('./local.mjs');
} finally {
  await web?.close();
  await backend.close();
}
