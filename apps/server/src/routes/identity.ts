import { randomBytes, randomUUID } from 'node:crypto';
import { checkDisplayName, type FieldError } from '@ragdoc/contracts';
import type { Pool, RowDataPacket } from 'mysql2/promise';
import type { RequestContext } from '../http/context.ts';
import { errors } from '../http/errors.ts';
import { readJsonBody, sendJson } from '../http/json.ts';
import { hashPassword } from '../security/password.ts';
import { finishLogin, requireSession } from './auth.ts';

type Provider = 'wechat' | 'feishu';
type Social = { kind: Provider; subject: string };
type Flow = { expires: number; provider?: Provider; state?: string; social?: Social; ticket?: string; verifiedPhone?: string };
const flows = new Map<string, Flow>();
const invalid = (message: string) => errors.validation(message, []);
const nonce = () => randomBytes(24).toString('hex');

export function phoneNumber(input: string) {
  const number = input.replace(/[\s()-]/g, '');
  if (/^1[3-9]\d{9}$/.test(number)) return '+86' + number;
  if (!/^\+[1-9]\d{7,14}$/.test(number)) throw invalid('请输入正确的手机号，境外号码请加国际区号');
  return number;
}

async function remote(url: string, init: RequestInit = {}) {
  try {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw Error();
    return await response.json() as {
      status?: string; to?: string; access_token?: string; openid?: string; data?: { open_id?: string };
    };
  } catch {
    throw invalid('验证未通过，请检查验证码或稍后重试');
  }
}

async function sms(phone: string, code?: string) {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE_SID } = process.env;
  const auth = Buffer.from(TWILIO_ACCOUNT_SID + ':' + TWILIO_AUTH_TOKEN).toString('base64');
  const path = code ? 'VerificationCheck' : 'Verifications';
  const result = await remote('https://verify.twilio.com/v2/Services/' + TWILIO_VERIFY_SERVICE_SID + '/' + path, {
    method: 'POST', headers: { Authorization: 'Basic ' + auth },
    body: new URLSearchParams(code ? { To: phone, Code: code } : { To: phone, Channel: 'sms' }),
  });
  if (result.to !== phone || result.status !== (code ? 'approved' : 'pending'))
    throw invalid('短信验证未通过，请重试');
}

async function exchange(kind: Provider, id: string, secret: string, redirect: string, code: string) {
  let openId: string | undefined;
  if (kind === 'wechat') {
    const query = new URLSearchParams({ appid: id, secret, code, grant_type: 'authorization_code' });
    const result = await remote('https://api.weixin.qq.com/sns/oauth2/access_token?' + query);
    if (result.access_token) openId = result.openid;
  } else {
    const token = await remote('https://open.feishu.cn/open-apis/authen/v2/oauth/token', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'authorization_code', client_id: id, client_secret: secret, code, redirect_uri: redirect }),
    });
    if (token.access_token) {
      const info = await remote('https://open.feishu.cn/open-apis/authen/v1/user_info', {
        headers: { Authorization: 'Bearer ' + token.access_token },
      });
      openId = info.data?.open_id;
    }
  }
  if (typeof openId !== 'string' || !openId) throw invalid('授权失败，请重新登录');
  return { kind, subject: id + ':' + openId };
}

// Only called after the SMS service confirms possession of the normalized number.
export async function linkVerifiedPhone(pool: Pool, phone: string, social?: Social, existing?: string, name?: string) {
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const [rows] = await db.execute<RowDataPacket[]>(
      "SELECT user_id FROM login_identities WHERE kind='phone' AND subject=? FOR UPDATE", [phone]);
    const owner = rows[0]?.user_id as string | undefined;
    if (owner && name) throw invalid('手机号已注册，请重新登录');
    if (existing && owner && owner !== existing) throw invalid('手机号已绑定其他账号，请使用原账号登录');
    const id = owner ?? existing ?? randomUUID();
    if (!owner && !existing) {
      if (!name) {
        await db.rollback();
        return null;
      }
      const hash = await hashPassword(nonce());
      await db.execute('INSERT INTO users(id,email,password_hash,display_name,created_at,updated_at) VALUES(?,?,?,?,NOW(3),NOW(3))',
        [id, id + '@phone.invalid', hash, name]);
    }
    const insert = 'INSERT INTO login_identities(kind,subject,user_id) VALUES(?,?,?)';
    if (!owner) await db.execute(insert, ['phone', phone, id]);
    if (social) await db.execute(insert, [social.kind, social.subject, id]);
    await db.commit();
    return id;
  } catch (error) {
    await db.rollback();
    if ((error as { code?: string }).code === 'ER_DUP_ENTRY')
      throw invalid('该账号已绑定同类登录方式，请使用原登录方式');
    throw error;
  } finally {
    db.release();
  }
}

export async function identity(ctx: RequestContext) {
  const input = ctx.method === 'GET' ? { action: 'options' } : await readJsonBody(ctx.req, ctx.config.bodyLimitBytes);
  if (!input || typeof input !== 'object') throw invalid('参数错误');
  const value = (key: string) => {
    const field = (input as Record<string, unknown>)[key];
    return typeof field === 'string' ? field.trim() : '';
  };
  const action = value('action');
  const pool = ctx.stores.mysql;
  const env = process.env;
  const origin = env.AUTH_PUBLIC_ORIGIN;
  const phone = !!(pool && env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_VERIFY_SERVICE_SID);
  const options = {
    phone,
    wechat: !!(phone && origin && env.WECHAT_APP_ID && env.WECHAT_APP_SECRET),
    feishu: !!(phone && origin && env.FEISHU_APP_ID && env.FEISHU_APP_SECRET),
  };
  const reply = (body: object) => sendJson(ctx.res, 200, body);
  if (action === 'options') return reply(options);
  if (!pool || !phone) throw invalid('手机号登录暂未配置');
  function limit(key: string, count: number, windowMs = 900000) {
    const check = ctx.limiter.consume('identity:' + key, { limit: count, windowMs }, ctx.now);
    if (!check.allowed) throw errors.rateLimited(check.retryAfterSeconds);
  }
  limit('ip:' + ctx.clientIp, 30);
  for (const [key, entry] of flows) if (entry.expires <= ctx.now) flows.delete(key);
  const cookie = ctx.cookies.rag_login ?? '';
  const flow = flows.get(cookie);
  function remember(entry: Omit<Flow, 'expires'>) {
    if (flows.size >= 5000) throw errors.rateLimited(60);
    const key = nonce();
    flows.set(key, { ...entry, expires: ctx.now + 600000 });
    ctx.res.setHeader('Set-Cookie', 'rag_login=' + key + '; Path=/api/auth/identity; HttpOnly; SameSite=Lax; Max-Age=600' +
      (ctx.config.cookieSecure ? '; Secure' : ''));
  }
  async function login(id: string) {
    const user = await ctx.stores.users.findById(id);
    if (!user) throw errors.invalidCredentials();
    return finishLogin(ctx, user);
  }
  if (action === 'completeRegistration') {
    if (!flow?.verifiedPhone || !flow.ticket || flow.ticket !== value('ticket'))
      throw invalid('验证已失效，请重新登录');
    const fields: FieldError[] = [];
    const name = checkDisplayName(value('displayName'), fields);
    if (!name) throw errors.validation(fields[0]!.message, fields);
    flows.delete(cookie);
    const id = await linkVerifiedPhone(pool, flow.verifiedPhone, flow.social, undefined, name);
    if (!id) throw invalid('注册失败，请重新登录');
    return login(id);
  }
  if (action === 'start' || action === 'exchange') {
    const kind = value('provider');
    if ((kind !== 'wechat' && kind !== 'feishu') || !options[kind]) throw invalid('当前登录方式不可用');
    const id = env[kind.toUpperCase() + '_APP_ID']!;
    const secret = env[kind.toUpperCase() + '_APP_SECRET']!;
    const redirect = new URL('/login?provider=' + kind, origin).href;
    if (action === 'start') {
      const state = nonce();
      remember({ state, provider: kind });
      const query = new URLSearchParams({ redirect_uri: redirect, response_type: 'code', state });
      if (kind === 'wechat') {
        query.set('appid', id);
        query.set('scope', 'snsapi_login');
        return reply({ url: 'https://open.weixin.qq.com/connect/qrconnect?' + query + '#wechat_redirect' });
      }
      query.set('client_id', id);
      return reply({ url: 'https://accounts.feishu.cn/open-apis/authen/v1/authorize?' + query });
    }
    if (!flow || flow.provider !== kind || !flow.state || flow.state !== value('state') || !value('code'))
      throw invalid('授权已失效，请重新登录');
    flow.state = '';
    const social = await exchange(kind, id, secret, redirect, value('code'));
    const [rows] = await pool.execute<RowDataPacket[]>(
      'SELECT user_id FROM login_identities WHERE kind=? AND subject=?', [kind, social.subject]);
    if (rows[0]) {
      flows.delete(cookie);
      return login(rows[0].user_id);
    }
    flow.social = social;
    flow.ticket = nonce();
    return reply({ ticket: flow.ticket });
  }
  const number = phoneNumber(value('phone'));
  if (action === 'send') {
    limit('send:' + ctx.clientIp, 5);
    limit('cooldown:' + number, 1, 60000);
    limit('daily:' + number, 10, 86400000);
    await sms(number);
    return reply({ sent: true });
  }
  if (!['login','link','bind'].includes(action) || !/^\d{4,10}$/.test(value('code')))
    throw invalid('请输入短信验证码');
  const existing = action === 'bind' ? (await requireSession(ctx)).user.id : undefined;
  const social = action === 'link' ? flow?.social : undefined;
  if (action === 'link' && (!social || flow?.verifiedPhone || flow?.ticket !== value('ticket'))) throw invalid('授权已失效，请重新登录');
  limit('verify:' + number, 8);
  await sms(number, value('code'));
  if (social && !flows.delete(cookie)) throw invalid('授权已失效');
  const id = await linkVerifiedPhone(pool, number, social, existing);
  if (!id) {
    const ticket = nonce();
    remember({ verifiedPhone: number, ticket, social });
    return reply({ registrationTicket: ticket });
  }
  if (existing) return reply({ bound: true });
  return login(id);
}
