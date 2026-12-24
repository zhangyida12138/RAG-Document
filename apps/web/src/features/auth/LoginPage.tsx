import { message } from '../../components/message.tsx';
import { postJson } from '../../api/http.ts';
import type { AuthResponse } from '@ragdoc/contracts';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Button, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { validateLogin, validateRegister, DISPLAY_NAME_MAX_LENGTH } from '@ragdoc/contracts';
import type { FieldError } from '@ragdoc/contracts';

import { login } from '../../api/auth.ts';
import { ApiError } from '../../api/http.ts';
import { resolveReturnTo } from '../../app/paths.ts';
import { OtherLogin } from './OtherLogin.tsx';
import { ArrowRightIcon } from '../../components/icons.tsx';
import { useSession } from './session.tsx';
import classes from './LoginPage.module.css';

const FIELD_ORDER = ['email', 'displayName', 'password'] as const;

type FieldKey = (typeof FIELD_ORDER)[number];

type FieldErrors = Partial<Record<FieldKey, string>>;

type Failure = {
  message: string;
  fields: FieldErrors;
};

/** 只保留登录表单能呈现的字段错误，字段顺序决定聚焦顺序。 */
function toFieldErrors(errors: readonly FieldError[]): FieldErrors {
  const next: FieldErrors = {};
  for (const error of errors) {
    if (error.field === 'displayName' || error.field === 'email' || error.field === 'password') {
      if (next[error.field] === undefined) {
        next[error.field] = error.message;
      }
    }
  }
  return next;
}

/** 把契约错误码翻译成可操作的中文提示（错误码见 packages/contracts 的 ERROR_CODES）。 */
function describeFailure(error: unknown): Failure {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'EMAIL_TAKEN':
        return { message: '邮箱已注册，请直接登录。', fields: {} };
      case 'INVALID_CREDENTIALS':
        return { message: '邮箱或密码不正确，请检查后重试。', fields: {} };
      case 'ACCOUNT_DISABLED':
        return { message: '该账号已停用，请联系管理员。', fields: {} };
      case 'RATE_LIMITED':
        return {
          message:
            error.retryAfterSeconds === null
              ? '尝试次数过多，请稍后再试。'
              : `尝试次数过多，请在 ${error.retryAfterSeconds} 秒后重试。`,
          fields: {},
        };
      case 'VALIDATION_ERROR':
        return {
          message: '提交内容未通过校验，请修正标红字段后重试。',
          fields: toFieldErrors(error.details),
        };
      case 'ORIGIN_NOT_ALLOWED':
        return {
          message: '当前来源未被服务端允许，请通过开发服务器（http://localhost:5173）访问。',
          fields: {},
        };
      case 'CSRF_INVALID':
        return { message: '安全令牌已刷新，请再次点击登录。', fields: {} };
      case 'PAYLOAD_TOO_LARGE':
        return { message: '提交内容过大，请检查输入是否过长。', fields: {} };
      case 'NETWORK_ERROR':
        return { message: '无法连接服务端，请确认后端已启动后重试。', fields: {} };
      case 'UNAUTHENTICATED':
        return { message: '会话已失效，请重新登录。', fields: {} };
      default:
        return { message: `登录失败（${error.code}），请稍后重试。`, fields: {} };
    }
  }
  return { message: '登录失败，请稍后重试。', fields: {} };
}

export function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { state, signIn } = useSession();
  const returnTo = resolveReturnTo(searchParams.get('returnTo'));

  const [register, setRegister] = useState(false);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [pending, setPending] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);

  useEffect(() => { document.title = register ? "注册" : "登录"; }, [register]);

  // 进入登录页把焦点放到邮箱，键盘用户无需先 Tab 过品牌区
  useEffect(() => {
    emailRef.current?.focus();
  }, []);

  // 已登录（含浏览器回退到 /login）直接回目标页
  useEffect(() => {
    if (state.status === 'authenticated') {
      navigate(returnTo, { replace: true });
    }
  }, [state.status, returnTo, navigate]);

  function focusFirstInvalid(fields: FieldErrors) {
    const first = FIELD_ORDER.find((key) => fields[key] !== undefined);
    if (first === undefined) {
      return;
    }
    formRef.current?.querySelector<HTMLInputElement>(`input[name="${first}"]`)?.focus();
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) {
      return;
    }

    // 客户端先跑一遍共享契约，避免可预判的往返；服务端仍会再校验一次
    const validation = register ? validateRegister({ email, displayName, password }) : validateLogin({ email, password });
    if (!validation.ok) {
      const fields = toFieldErrors(validation.errors);
      setFieldErrors(fields);
      focusFirstInvalid(fields);
      return;
    }

    setFieldErrors({});
    setPending(true);

    try {
      const { user } = register
        ? await postJson<AuthResponse>('/api/auth/register', validation.value)
        : await login(validation.value);
      signIn(user, null);
      navigate(returnTo, { replace: true });
    } catch (error) {
      const failure = describeFailure(error);
      setFieldErrors(failure.fields);
      message.error(failure.message);
      setPending(false);
      focusFirstInvalid(failure.fields);
    }
  }

  return (
    <main className={classes.page}>
      <div className={classes.aura} aria-hidden="true" />
      <section
        className={`app-glass ${classes.card}`}
        aria-labelledby="login-title"

      >
        <Stack gap="md">
          <div className={classes.brandRow}>
            <svg width="58" height="58" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
              <path d="M5 15c10 0 18 3 25 9v31C23 49 15 46 5 46z" />
              <path d="M34 24C41 18 49 15 59 15v31c-10 0-18 3-25 9z" opacity=".68" />
              <path d="M32 19C34 10 42 4 52 3c-2 3-3 6-3 10-6 1-12 3-17 6z" />
            </svg>
            <Title id="login-title" order={1} className={classes.title}>
              {register ? '创建你的笔记空间' : '登录你的笔记空间'}
            </Title>
          </div>
          <OtherLogin returnTo={returnTo} register={register} pending={pending}>

          <form ref={formRef} noValidate onSubmit={handleSubmit} aria-busy={pending}>
            <Stack gap="md">
              <TextInput
                ref={emailRef}
                name="email"
                label="邮箱"
                placeholder="请输入邮箱地址"
                autoComplete="username"
                inputMode="email"
                spellCheck={false}
                size="md"
                withAsterisk={false}
                required
                disabled={pending}
                value={email}
                aria-invalid={fieldErrors.email !== undefined}
                error={fieldErrors.email}
                onChange={(event) => {
                  setEmail(event.currentTarget.value);
                  if (fieldErrors.email !== undefined) {
                    setFieldErrors((prev) => ({ ...prev, email: undefined }));
                  }
                }}
              />

              {register && (
                <TextInput
                  name="displayName"
                  label="昵称"
                  placeholder="协作时显示的名字"
                  autoComplete="nickname"
                  maxLength={DISPLAY_NAME_MAX_LENGTH}
                  required
                  withAsterisk={false}
                  disabled={pending}
                  size="md"
                  value={displayName}
                  error={fieldErrors.displayName}
                  onChange={event => {
                    setDisplayName(event.currentTarget.value);
                    setFieldErrors(prev => ({ ...prev, displayName: undefined }));
                  }}
                />
              )}
              <PasswordInput
                name="password"
                label="密码"
                placeholder={register ? "请输入 10 至 200 位密码" : "请输入密码"}
                autoComplete={register ? 'new-password' : 'current-password'}
                size="md"
                withAsterisk={false}
                required
                disabled={pending}
                value={password}
                aria-invalid={fieldErrors.password !== undefined}
                error={fieldErrors.password}
                onChange={(event) => {
                  setPassword(event.currentTarget.value);
                  if (fieldErrors.password !== undefined) {
                    setFieldErrors((prev) => ({ ...prev, password: undefined }));
                  }
                }}
              />

              <Button
                type="submit"
                size="md"
                fullWidth
                loading={pending}
                rightSection={pending ? null : <ArrowRightIcon />}
              >
                {pending ? '请稍候…' : register ? '注册并登录' : '登录'}
              </Button>
            </Stack>
          </form>


          <Button
            variant="subtle"
            size="sm"
            disabled={pending}
            onClick={() => {
              setRegister(!register);
              setFieldErrors({});
            }}
          >
            {register ? '已有账号？返回登录' : '没有账号？创建账号'}
          </Button>
          </OtherLogin>
        </Stack>
      </section>
    </main>
  );
}
