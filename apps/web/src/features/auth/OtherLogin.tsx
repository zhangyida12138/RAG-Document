import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Divider, Group, Stack, Text, TextInput } from '@mantine/core';
import { postJson, requestJson } from '../../api/http.ts';
import { resolveReturnTo } from '../../app/paths.ts';

type Options = { phone: boolean; wechat: boolean; feishu: boolean };
const endpoint = '/api/auth/identity';
const destination = 'rag-login-return';

export function OtherLogin({ bind = false, returnTo = '/' }: { bind?: boolean; returnTo?: string }) {
  const [options, setOptions] = useState<Options>();
  const [phoneMode, setPhoneMode] = useState(bind);
  const [ticket, setTicket] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [error, setError] = useState('');
  const [bound, setBound] = useState(false);
  const started = useRef(false);
  const target = useRef(returnTo);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : '登录失败，请重试');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void requestJson<Options>(endpoint).then(setOptions)
      .catch(() => setError('无法获取登录方式'));
    const params = new URLSearchParams(location.search);
    const provider = params.get('provider');
    if (bind || !provider) return;
    history.replaceState(history.state, '', '/login');
    target.current = resolveReturnTo(sessionStorage.getItem(destination));
    sessionStorage.removeItem(destination);
    void run(async () => {
      const result = await postJson<{ ticket?: string }>(endpoint, {
        action: 'exchange', provider, code: params.get('code'), state: params.get('state'),
      });
      if (!result.ticket) return location.replace(target.current);
      setTicket(result.ticket);
      setPhoneMode(true);
    });
  }, [bind]);
  useEffect(() => {
    if (!wait) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  function start(provider: 'wechat' | 'feishu') {
    void run(async () => {
      const { url } = await postJson<{ url: string }>(endpoint, { action: 'start', provider });
      sessionStorage.setItem(destination, returnTo);
      location.assign(url);
    });
  }
  if (bound) return <Alert color="teal">手机号已绑定，可使用短信验证码登录此账号。</Alert>;
  return (
    <Stack gap="xs">
      {!bind && <Divider label="其他登录方式" />}
      {error && <Alert color="red" role="alert">{error}</Alert>}
      {!phoneMode && (
        <Group grow gap="xs">
          <Button variant="light" color="teal" disabled={busy || !options?.wechat} onClick={() => start('wechat')}>微信</Button>
          <Button variant="light" disabled={busy || !options?.feishu} onClick={() => start('feishu')}>飞书</Button>
          <Button variant="light" color="gray" disabled={busy || !options?.phone} onClick={() => setPhoneMode(true)}>手机号</Button>
        </Group>
      )}
      {options && !options.phone && <Text size="xs" c="dimmed">管理员尚未配置短信验证服务。</Text>}
      {phoneMode && options?.phone && (
        <>
          <Text size="sm">{bind ? '验证后将手机号绑定到当前账号。' :
            (ticket ? '授权成功，请验证手机号。' : '') + '首次验证将创建账号。已有邮箱账号请先登录，在设置中绑定手机号。'}</Text>
          <TextInput label="手机号" type="tel" autoComplete="tel" placeholder="国内手机号或带国际区号的号码"
            value={phone} disabled={busy} onChange={e => setPhone(e.currentTarget.value)} />
          <Group align="end" gap="xs">
            <TextInput flex={1} label="短信验证码" autoComplete="one-time-code" inputMode="numeric"
              value={code} disabled={busy} onChange={e => setCode(e.currentTarget.value)} />
            <Button variant="light" disabled={!phone || busy || wait > 0} onClick={() => run(async () => {
              await postJson(endpoint, { action: 'send', phone });
              setWait(60);
            })}>{wait ? wait + ' 秒后重发' : '发送验证码'}</Button>
          </Group>
          <Button disabled={!phone || !code || busy} onClick={() => run(async () => {
            await postJson(endpoint, { action: bind ? 'bind' : ticket ? 'link' : 'login', phone, code, ticket });
            if (bind) setBound(true);
            else location.replace(target.current);
          })}>{bind ? '确认绑定' : '验证并登录'}</Button>
          {!bind && <Button variant="subtle" disabled={busy} onClick={() => {
            setPhoneMode(false); setTicket(''); setError(''); setCode('');
          }}>返回其他登录方式</Button>}
        </>
      )}
    </Stack>
  );
}
