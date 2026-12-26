// One-shot reference client. No tokens on disk, no document writes.
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export const redirect = 'http://127.0.0.1:8756/callback';

async function getCode(url, state, open) {
  let done;
  const callback = new Promise((resolve) => {
    done = resolve;
  });
  const server = createServer((req, res) => {
    const target = new URL(req.url, redirect);
    if (
      req.method !== 'GET' ||
      req.headers.host !== '127.0.0.1:8756' ||
      target.pathname !== '/callback' ||
      target.searchParams.get('state') !== state
    ) {
      res.writeHead(400).end('Invalid callback');
      return;
    }
    const code = target.searchParams.get('code');
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(code ? '已收到授权码，请返回终端。' : '未获得授权。');
    done(code);
  });
  let timer;
  try {
    server.listen(8756, '127.0.0.1');
    await once(server, 'listening');
    timer = setTimeout(() => done(null), 180000);
    await open(url);
    const code = await callback;
    if (!code) throw Error('授权被拒绝或超时');
    return code;
  } finally {
    clearTimeout(timer);
    server.close();
  }
}

export async function demo({ base, clientId, mode, query, open }) {
  if (!base || !clientId || !['mcp', 'api'].includes(mode) || !query?.trim() || query.length > 200)
    throw Error('用法：node scripts/agent-reader.mjs <站点> <client_id> <api|mcp> <关键词>');
  const url = new URL(base);
  if (
    base !== url.origin ||
    !(
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
    )
  )
    throw Error('请输入 HTTPS 站点根地址或本地开发地址，末尾不加斜杠');
  const resource = base + (mode === 'mcp' ? '/mcp' : '/api/open/v1');
  const random = () => randomBytes(32).toString('base64url');
  const verifier = random(),
    state = random();
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    resource,
    state,
    redirect_uri: redirect,
    scope: 'documents:search documents:read',
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  const code = await getCode(base + '/oauth/authorize?' + params, state, open);
  async function request(path, init) {
    const res = await fetch(path, { ...init, signal: AbortSignal.timeout(15000), redirect: 'error' });
    if (!res.ok) throw Error('HTTP ' + res.status + ' ' + new URL(path).pathname);
    return res.json();
  }
  const post = (name, data) =>
    request(base + '/api/oauth/' + name, {
      method: 'POST',
      body: new URLSearchParams({ client_id: clientId, ...data }),
    });
  const tokens = await post('token', {
    grant_type: 'authorization_code',
    code,
    resource,
    redirect_uri: redirect,
    code_verifier: verifier,
  });
  const headers = { Authorization: 'Bearer ' + tokens.access_token };
  let agent;
  try {
    if (mode === 'mcp') {
      agent = new Client({ name: 'rag-reader-example', version: '1.0.0' });
      await agent.connect(
        new StreamableHTTPClientTransport(new URL(resource), { requestInit: { headers, redirect: 'error' } }),
      );
    }
    const tool = async (name, args) => {
      const r = await agent.callTool({ name, arguments: args });
      if (r.isError || !r.structuredContent) throw Error('MCP 调用失败 ' + name);
      return r.structuredContent;
    };
    let cursor;
    for (let page = 0; page < 10; page++) {
      const args = { q: query, limit: 5, ...(cursor ? { cursor } : {}) };
      const result = agent
        ? await tool('search_documents', args)
        : await request(resource + '/search?' + new URLSearchParams(args), { headers });
      const hit = result.items.find((item) => !item.board);
      if (hit) {
        const doc = agent
          ? await tool('read_document', { id: hit.id, maxChars: 500, version: hit.version })
          : await request(
              resource +
                '/documents/' +
                encodeURIComponent(hit.id) +
                '/content?maxChars=500&version=' +
                encodeURIComponent(hit.version),
              { headers },
            );
        return {
          title: doc.title,
          url: doc.url,
          version: doc.version,
          preview: doc.content,
        };
      }
      cursor = result.cursor;
      if (!cursor) return { message: '未找到可读的文本笔记' };
    }
    return { message: '已查询 10 页，请缩小检索范围' };
  } finally {
    try {
      await agent?.close();
    } finally {
      await post('revoke', { token: tokens.refresh_token });
    }
  }
}

if (import.meta.main) {
  const [base, clientId, mode, query] = process.argv.slice(2);
  try {
    const result = await demo({
      base,
      clientId,
      mode,
      query,
      open: (url) => console.log('请在本机浏览器打开以下地址完成授权（3 分钟内）\n' + url),
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
