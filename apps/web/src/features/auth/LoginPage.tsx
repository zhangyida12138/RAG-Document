import { postJson } from '../../api/http.ts';
import type { AuthResponse } from '@ragdoc/contracts';
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Alert, Button, PasswordInput, Stack, Text, TextInput, Title } from '@mantine/core';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { validateLogin } from '@ragdoc/contracts';
import type { FieldError } from '@ragdoc/contracts';

import { login } from '../../api/auth.ts';
import { ApiError } from '../../api/http.ts';
import { resolveReturnTo } from '../../app/paths.ts';
import { OtherLogin } from './OtherLogin.tsx';
import { AlertIcon, ArrowRightIcon, BrandMarkIcon } from '../../components/icons.tsx';
import { useSession } from './session.tsx';
import classes from './LoginPage.module.css';

const FIELD_ORDER = ['email', 'password'] as const;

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
    if (error.field === 'email' || error.field === 'password') {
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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);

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
    const validation = validateLogin({ email, password });
    if (!validation.ok) {
      const fields = toFieldErrors(validation.errors);
      setFieldErrors(fields);
      setFormError(null);
      focusFirstInvalid(fields);
      return;
    }

    setFieldErrors({});
    setFormError(null);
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
      setFormError(failure.message);
      setPending(false);
      // 错误区域可聚焦，提交失败后键盘/读屏用户直接落在提示上
      window.requestAnimationFrame(() => {
        alertRef.current?.focus();
      });
    }
  }

  return (
    <main className={classes.page}>
      <div className={classes.aura} aria-hidden="true" />
      <section
        className={`app-glass ${classes.card}`}
        aria-labelledby="login-title"
        aria-describedby="login-subtitle"
      >
        <Stack gap="lg">
          <div className={classes.brandRow}>
            <span className={classes.brandMark} aria-hidden="true">
              <BrandMarkIcon size={34} />
            </span>
          </div>

          <div>
            <Title id="login-title" order={1} className={classes.title}>
              RAG Document
            </Title>
            <Text id="login-subtitle" className={classes.subtitle} size="sm">
              {register ? '创建你的笔记空间' : '登录你的笔记空间'}
            </Text>
          </div>

          {formError === null ? null : (
            <Alert
              ref={alertRef}
              tabIndex={-1}
              variant="light"
              color="red"
              title={register ? '注册未成功' : '登录未成功'}
              icon={<AlertIcon />}
              className={classes.alert}
              role="alert"
              aria-live="assertive"
            >
              {formError}
            </Alert>
          )}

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
                error={fieldErrors.email ?? null}
                onChange={(event) => {
                  setEmail(event.currentTarget.value);
                  if (fieldErrors.email !== undefined) {
                    setFieldErrors((prev) => ({ ...prev, email: undefined }));
                  }
                }}
              />

              <PasswordInput
                name="password"
                label="密码"
                placeholder="请输入密码"
                autoComplete={register ? 'new-password' : 'current-password'}
                size="md"
                withAsterisk={false}
                required
                disabled={pending}
                value={password}
                aria-invalid={fieldErrors.password !== undefined}
                error={fieldErrors.password ?? null}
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
          {!register && <OtherLogin returnTo={returnTo} />}

          <Button
            variant="subtle"
            size="sm"
            disabled={pending}
            onClick={() => {
              setRegister(!register);
              setFieldErrors({});
              setFormError(null);
            }}
          >
            {register ? '已有账号？返回登录' : '没有账号？创建账号'}
          </Button>
        </Stack>
      </section>
    </main>
  );
}
