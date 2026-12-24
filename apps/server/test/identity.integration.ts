import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { CSRF_HEADER_NAME } from '@ragdoc/contracts';
import { databaseUrl } from '../src/config.ts';
import { createMysqlStores } from '../src/store/mysql.ts';
import { createTestServer, TEST_PASSWORD } from './helpers.ts';

const uri = databaseUrl(process.env);
assert(uri?.startsWith('mysql://ragdoc:') && new URL(uri).hostname === '127.0.0.1' && !process.env.DATABASE_URL);
const stores = createMysqlStores(uri!);
const server = await createTestServer({ stores });
const key = randomUUID();
const phone = '+1' + String(BigInt('0x' + key.slice(0, 8))).padStart(10, '0');
const ids: string[] = [];
Object.assign(process.env, {
  TWILIO_ACCOUNT_SID: 'test', TWILIO_AUTH_TOKEN: 'test', TWILIO_VERIFY_SERVICE_SID: 'test',
  AUTH_PUBLIC_ORIGIN: 'http://localhost:5173', WECHAT_APP_ID: key, WECHAT_APP_SECRET: 'test',
  FEISHU_APP_ID: key, FEISHU_APP_SECRET: 'test',
});
const original = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input);
  if (url.startsWith('http://127.0.0.1:')) return original(input, init);
  if (url.startsWith('https://verify.twilio.com/')) {
    const form = init!.body as URLSearchParams;
    return Response.json({ to: form.get('To'), status: form.get('Code') === '654321' ? 'approved' : 'pending' });
  }
  if (url.startsWith('https://api.weixin.qq.com/') || url.startsWith('https://open.feishu.cn/'))
    return Response.json({ access_token: 'test', openid: key, data: { open_id: key } });
  throw Error('Unexpected request');
};
async function post(body: object, path = '/api/auth/identity') {
  const response = await server.request(path, { method: 'POST', body, headers: { [CSRF_HEADER_NAME]: await server.ensureCsrf() } });
  return {
    ok: response.ok, status: response.status,
    json: async () => await response.json() as { user: { id: string; displayName: string }; registrationTicket?: string; ticket?: string; url: string },
  };
}
try {
  const account = await post({ email: key + '@example.com', password: TEST_PASSWORD, displayName: '测试用户' }, '/api/auth/register');
  const user = (await account.json()).user;
  ids.push(user.id);
  assert.ok((await post({ action: 'send', phone })).ok);
  assert.equal((await post({ action: 'send', phone })).status, 429);
  assert.equal((await post({ action: 'bind', phone, code: '000000' })).ok, false);
  assert.ok((await post({ action: 'bind', phone, code: '654321' })).ok);
  for (const provider of ['wechat', 'feishu', 'wechat']) {
    await post({}, '/api/auth/logout');
    const start = await post({ action: 'start', provider });
    const state = new URL((await start.json()).url).searchParams.get('state');
    const callback = { action: 'exchange', provider, code: 'test', state };
    assert.equal((await post({ ...callback, state: 'bad' })).ok, false);
    const result = await (await post(callback)).json();
    assert.equal((await post(callback)).ok, false);
    const login = result.ticket ? await (await post({ action: 'link', ticket: result.ticket, phone, code: '654321' })).json() : result;
    assert.equal(login.user.id, user.id);
  }
  await post({}, '/api/auth/logout');
  const sms = await post({ action: 'login', phone, code: '654321' });
  assert.equal((await sms.json()).user.id, user.id);
  const second = await post({ email: randomUUID() + '@example.com', password: TEST_PASSWORD, displayName: '测试用户' }, '/api/auth/register');
  ids.push((await second.json()).user.id);
  assert.equal((await post({ action: 'bind', phone, code: '654321' })).ok, false);
  const freshPhone = '+44' + phone.slice(2);
  const [prior] = await stores.mysql!.execute("SELECT user_id FROM login_identities WHERE kind='phone' AND subject=?", [freshPhone]);
  assert.deepEqual(prior, []);
  const { registrationTicket } = await (await post({ action: 'login', phone: freshPhone, code: '654321' })).json();
  assert.ok(registrationTicket);
  const complete = { action: 'completeRegistration', ticket: registrationTicket, displayName: '新成员' };
  assert.equal((await post({ ...complete, displayName: '   ' })).status, 400);
  const fresh = (await (await post(complete)).json()).user;
  assert.equal(fresh.displayName, '新成员');
  assert.equal((await post(complete)).ok, false);
  ids.push(fresh.id);
  assert.notEqual(fresh.id, user.id);
  await stores.mysql!.execute("UPDATE users SET status='disabled' WHERE id=?", [fresh.id]);
  assert.equal((await post({ action: 'login', phone: freshPhone, code: '654321' })).ok, false);
  console.log('Identity integration OK');
} finally {
  globalThis.fetch = original;
  for (const id of ids) await stores.mysql!.execute('DELETE FROM users WHERE id=?', [id]);
  await server.app.close();
}
