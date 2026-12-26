import { writeFile } from 'node:fs/promises';
import { createTestServer } from '../apps/server/test/helpers.ts';

// Generate the importable spec through the public route using in-memory stores.
const server = await createTestServer({ config: { allowedOrigins: ['https://notes.example.test'] } });
try {
  const response = await server.request('/api/open/v1/openapi.json');
  if (!response.ok) throw Error('OpenAPI generation failed: HTTP ' + response.status);
  const spec = await response.json();
  if (!spec.openapi || !spec.paths) throw Error('Invalid OpenAPI document');
  await writeFile(new URL('../docs/openapi.json', import.meta.url), JSON.stringify(spec, null, 2) + '\n');
} finally {
  await server.close();
}
