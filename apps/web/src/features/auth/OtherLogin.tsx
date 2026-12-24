import { ErrorMessage, message } from '../../components/message.tsx';
import type { ReactNode } from 'react';
import { DISPLAY_NAME_MAX_LENGTH } from '@ragdoc/contracts';
import classes from './LoginPage.module.css';
import { useEffect, useRef, useState } from 'react';
import { Alert, Button, Divider, Group, Stack, Tabs, Text, TextInput } from '@mantine/core';
import { postJson, requestJson } from '../../api/http.ts';
import { resolveReturnTo } from '../../app/paths.ts';

type Options = { phone: boolean; wechat: boolean; feishu: boolean };
const endpoint = '/api/auth/identity';
const destination = 'rag-login-return';

type Props = {
  bind?: boolean;
  returnTo?: string;
  register?: boolean;
  pending?: boolean;
  children?: ReactNode;
};

const logos = {
  wechat: new URL('./wechat.svg', import.meta.url).href,
  feishu: new URL('./feishu.svg', import.meta.url).href,
};
export function OtherLogin({ bind = false, returnTo = '/', register, pending, children }: Props) {
  const [options, setOptions] = useState<Options>();
  const [failed, setFailed] = useState(false);
  const [phoneMode, setPhoneMode] = useState(bind);
  const [ticket, setTicket] = useState('');
  const [registration, setRegistration] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  const [bound, setBound] = useState(false);
  const started = useRef(false);
  const target = useRef(returnTo);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    try {
      await task();
    } catch (err) {
      message.error(err instanceof Error ? err.message : '登录失败，请重试');
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void requestJson<Options>(endpoint).then(setOptions)
      .catch(() => setFailed(true));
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

  const unavailable = '管理员尚未配置短信验证服务。';
  function enabled(method: keyof Options) {
    if (!options) message.error(failed ? '无法获取登录方式，请刷新后重试。' : '正在加载登录方式，请稍后重试。');
    else if (!options.phone) message.error(unavailable);
    else if (!options[method]) message.error(method === 'wechat' ? '管理员尚未配置微信登录。' : '管理员尚未配置飞书登录。');
    else return true;
    return false;
  }
  function start(provider: 'wechat' | 'feishu') {
    if (!enabled(provider)) return;
    void run(async () => {
      const { url } = await postJson<{ url: string }>(endpoint, { action: 'start', provider });
      sessionStorage.setItem(destination, returnTo);
      location.assign(url);
    });
  }
  if (bound) return <Alert color="teal">手机号已绑定，可使用短信验证码登录此账号。</Alert>;
  if (register) return <Stack gap="sm">{children}</Stack>;
  if (registration) return (
    <Stack gap="sm">
      <Text size="sm">手机号已验证，填写昵称即可完成注册。</Text>
      <TextInput autoFocus required label="昵称" autoComplete="nickname" maxLength={DISPLAY_NAME_MAX_LENGTH}
        value={name} onChange={event => setName(event.currentTarget.value)} disabled={busy} />
      <Button disabled={!name.trim() || busy} onClick={() => run(async () => {
        await postJson(endpoint, { action: 'completeRegistration', ticket: registration, displayName: name });
        location.replace(target.current);
      })}>注册并登录</Button>
      <Button variant="subtle" disabled={busy} onClick={() => location.replace('/login')}>返回登录</Button>
    </Stack>
  );
  const phoneForm = (
    <Stack gap="sm">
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
            const result = await postJson<{ registrationTicket?: string }>(endpoint,
              { action: bind ? 'bind' : ticket ? 'link' : 'login', phone, code, ticket });
            if (result.registrationTicket) return setRegistration(result.registrationTicket);
            if (bind) setBound(true);
            else location.replace(target.current);
          })}>{bind ? '确认绑定' : '验证并登录'}</Button>
    </Stack>
  );
  if (bind && !options?.phone) return (
    <>
      <ErrorMessage text={options ? unavailable : failed ? '加载失败，请稍后重试' : null} />
      <Text size="sm">{options || failed ? '请联系管理员开通短信验证后再绑定。' : '加载中…'}</Text>
    </>
  );
  if (bind) return phoneForm;
  return (
    <Stack gap="md">
      <Tabs value={phoneMode ? 'phone' : 'email'} onChange={mode => {
        if (mode === 'phone' && !enabled('phone')) return;
        if (mode === 'email') { setTicket(''); setCode(''); }
        setPhoneMode(mode === 'phone');
      }}>
        <Tabs.List grow>
          <Tabs.Tab value="email" disabled={busy || pending}>邮箱登录</Tabs.Tab>
          <Tabs.Tab value="phone" disabled={busy || pending}>手机号登录</Tabs.Tab>
        </Tabs.List>
        <Tabs.Panel value="email" pt="md"><Stack gap="xs">{children}</Stack></Tabs.Panel>
        <Tabs.Panel value="phone" pt="md">{phoneMode && phoneForm}</Tabs.Panel>
      </Tabs>
      <Divider label="其他登录方式" labelPosition="center" />
      <Group justify="center" gap="xl">
        {(['wechat', 'feishu'] as const).map(provider => {
          const label = provider === 'wechat' ? '微信登录' : '飞书登录';
          return (
            <button key={provider} type="button" title={label} aria-label={label} className={classes.social}
              disabled={busy || pending} onClick={() => start(provider)}>
              <img width="34" height="34" src={logos[provider]} alt="" />
            </button>
          );
        })}
      </Group>
    </Stack>
  );
}
