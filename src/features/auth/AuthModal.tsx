import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { bilingual } from '../../core/i18n';
import { authenticateSession } from '../../core/store';
import type { LangCode } from '../../core/types';
import { Icon } from '../../ui/icons';
import { clearTactileError, showTactileError, tactileActivation, vibrateTap } from '../../ui/tactile';
import {
  beginLoginSubmission,
  consumeLoginFocus,
  createLoginState,
  editLoginField,
  resolveLoginSubmission,
  type LoginErrorCode,
  type LoginField,
  type LoginMachineState,
} from './loginMachine';
import { createDialogLifecycle, type DialogLifecycleController } from '../mobile/dialogLifecycle';

export interface AuthModalProps {
  readonly open: boolean;
  readonly invoker?: HTMLElement | null;
  readonly presentation?: { readonly invoker: HTMLElement | null };
  readonly lang?: LangCode;
  readonly secure?: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly authenticate?: typeof authenticateSession;
}

const FIELD_SHELL_CLASS = 'rounded-lg border transition-colors flex h-9 w-full items-center';
const INPUT_CLASS = 'h-full w-full min-w-0 bg-transparent px-3 text-xs outline-none placeholder:text-muted-foreground';

export function AuthModal({
  open,
  invoker,
  presentation,
  lang = 'zh-CN',
  secure = typeof window === 'undefined' || window.isSecureContext !== false,
  onOpenChange,
  authenticate = authenticateSession,
}: AuthModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const fieldsRef = useRef<HTMLDivElement>(null);
  const lifecycleRef = useRef<DialogLifecycleController | null>(null);
  const openRef = useRef(open);
  const onOpenChangeRef = useRef(onOpenChange);
  const [state, setState] = useState(createLoginState);
  const stateRef = useRef(state);

  onOpenChangeRef.current = onOpenChange;
  openRef.current = open;
  const replaceState = (next: LoginMachineState): void => {
    stateRef.current = next;
    setState(next);
  };
  const edit = (field: LoginField, value: string): void => {
    if (fieldsRef.current) clearTactileError(fieldsRef.current);
    replaceState(editLoginField(stateRef.current, field, value));
  };


  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const form = formRef.current;
    if (!dialog || !form) return;
    const lifecycle = createDialogLifecycle({
      dialog,
      panel: form,
      onRequestClose: () => onOpenChangeRef.current(false),
      onExitComplete: () => replaceState(createLoginState()),
      initialFocus: (sheetMode) => {
        if (stateRef.current.showTwoFactor) return document.getElementById('auth-otp');
        return document.getElementById(sheetMode ? 'btn-auth-close' : 'auth-user');
      },
    });
    lifecycleRef.current = lifecycle;
    return () => {
      lifecycleRef.current = null;
      lifecycle.dispose();
      clearTactileError(fieldsRef.current ?? dialog);
    };
  }, []);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const lifecycle = lifecycleRef.current;
    if (!dialog || !lifecycle) return;
    if (open) {
      clearTactileError(fieldsRef.current ?? dialog);
      replaceState(createLoginState());
      const mobile = dialog.closest<HTMLElement>('#sg-stage')?.dataset.mobileApp === 'true';
      formRef.current?.querySelector('#auth-user')?.toggleAttribute('autofocus', !mobile);
      formRef.current?.querySelector('#btn-auth-close')?.toggleAttribute('autofocus', mobile);
      lifecycle.present(presentation ? presentation.invoker : invoker);
    } else if (dialog.open) {
      lifecycle.dismiss(stateRef.current.result === 'success');
      clearTactileError(fieldsRef.current ?? dialog);
    }
  }, [open, presentation]);

  useEffect(() => {
    const field = state.focusIntent;
    if (!field) return;
    document.getElementById(fieldId(field))?.focus();
    replaceState(consumeLoginFocus(stateRef.current));
  }, [state.focusIntent]);

  const submit: JSX.SubmitEventHandler<HTMLFormElement> = async (event) => {
    event.preventDefault();
    if (!openRef.current || !secure || stateRef.current.submissionId !== null) return;
    const fields = fieldsRef.current!;
    clearTactileError(fields);
    const submitter = event.submitter instanceof HTMLButtonElement ? event.submitter : null;
    const touched = tactileActivation(submitter);
    const attempt = beginLoginSubmission(stateRef.current);
    replaceState(attempt.state);
    const ticket = attempt.state.submissionId;
    if (!attempt.credentials || ticket === null) {
      showTactileError(fields, touched);
      return;
    }
    const { status } = await authenticate(attempt.credentials);
    if (!openRef.current || !dialogRef.current?.open || stateRef.current.submissionId !== ticket) return;
    if (status === 'success' && touched) vibrateTap();
    const settled = resolveLoginSubmission(stateRef.current, ticket, status);
    replaceState(settled);
    if (status === 'success') onOpenChangeRef.current(false);
    if (settled.result === status && (status === '2fa_invalid' || status === 'invalid_credentials')) {
      showTactileError(fields, touched);
    }
  };

  const formError = secure ? errorText(lang, state.formError) : bilingual(
    lang,
    '请使用 HTTPS 打开站点后再登录。',
    'Open this site over HTTPS to sign in.',
  );

  return (
    <dialog
      ref={dialogRef}
      id="auth-modal"
      data-open="false"
      closedby="any"
      aria-labelledby="auth-title"
      class="sg-native-dialog"
    >
      <form
        ref={formRef}
        id="auth-dialog"
        method="dialog"
        inert={!open}
        noValidate
        data-slot="dialog-content"
        class="km-login-dialog bg-popover w-full max-w-sm rounded-lg p-6"
        onSubmit={submit}
      >
        <div class="sg-sheet-handle-bar" aria-hidden="true"><span class="sg-sheet-handle" /></div>
        <div class="sg-sheet-drag-head flex items-center justify-between gap-3">
          <h1 id="auth-title" class="sg-text-balance text-sm font-semibold leading-[1.3] tracking-[-0.012em]">
            {bilingual(lang, '登录 Komari', 'Sign in to Komari')}
          </h1>
          <button id="btn-auth-close" type="button" class="sg-touch-close rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-8 w-8 shrink-0 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" aria-label={bilingual(lang, '关闭', 'Close')} onClick={() => onOpenChangeRef.current(false)}>
            <Icon name="close" class="h-4 w-4" />
          </button>
        </div>
        <div ref={fieldsRef} id="auth-fields" class="mt-4 space-y-4">
          <AuthField id="auth-user" name="username" type="text" label={bilingual(lang, '用户名', 'Username')} value={state.values.username} error={fieldErrorText(lang, state.fieldErrors.username)} describedBy={descriptionId(state, 'username')} disabled={!secure} autoComplete="username" enterKeyHint="next" onInput={(value) => edit('username', value)} />
          <AuthField id="auth-pass" name="password" type="password" label={bilingual(lang, '密码', 'Password')} value={state.values.password} error={fieldErrorText(lang, state.fieldErrors.password)} describedBy={descriptionId(state, 'password')} disabled={!secure} autoComplete="current-password" enterKeyHint={state.showTwoFactor ? 'next' : 'done'} onInput={(value) => edit('password', value)} />
          <div id="auth-otp-field" hidden={!state.showTwoFactor} class="space-y-1.5">
            <label for="auth-otp" class="block text-xs font-medium leading-[1.35] text-muted-foreground">{bilingual(lang, '两步验证码', 'Two-factor code')}</label>
            <div data-slot="input-group" class={FIELD_SHELL_CLASS}>
              <span class="sg-input-scale-slot">
                <input id="auth-otp" name="twoFactorCode" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} data-slot="input" aria-required="true" disabled={!secure || !state.showTwoFactor} aria-invalid={Boolean(state.fieldErrors.twoFactorCode)} aria-describedby={descriptionId(state, 'twoFactorCode')} value={state.values.twoFactorCode} class={`${INPUT_CLASS} mono-num tracking-[0.14em]`} onInput={(event) => edit('twoFactorCode', event.currentTarget.value)} />
              </span>
            </div>
            <p id="auth-otp-error" class="sg-text-pretty empty:hidden text-xs leading-[1.4] text-(--sg-danger)">{fieldErrorText(lang, state.fieldErrors.twoFactorCode)}</p>
          </div>
          <p id="auth-error" role="alert" class="sg-text-pretty empty:sr-only text-xs leading-[1.4] text-(--sg-danger)">{formError}</p>
          <p id="auth-status" role="status" class="sg-text-pretty empty:sr-only text-xs leading-[1.4] text-muted-foreground">
            {state.submissionId !== null ? bilingual(lang, '正在登录…', 'Signing in…') : ''}
          </p>
        </div>
        <div class="mt-6 flex items-center justify-end gap-2">
          <button id="btn-auth-cancel" type="button" class="rounded-lg border border-transparent inline-flex h-9 items-center justify-center px-4 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={() => onOpenChangeRef.current(false)}>{bilingual(lang, '取消', 'Cancel')}</button>
          <button id="btn-auth-submit" type="submit" data-tactile="error" disabled={!secure || state.submissionId !== null} class="rounded-lg border border-transparent bg-primary text-primary-foreground inline-flex h-9 items-center justify-center gap-2 px-4 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)">
            <Icon name="log-in" class="h-3.5 w-3.5" />
            {bilingual(lang, '登录', 'Sign in')}
          </button>
        </div>
      </form>
    </dialog>
  );
}

interface AuthFieldProps {
  readonly id: string;
  readonly name: string;
  readonly type: 'text' | 'password';
  readonly label: string;
  readonly value: string;
  readonly error: string;
  readonly describedBy?: string;
  readonly disabled: boolean;
  readonly autoComplete: string;
  readonly enterKeyHint: 'next' | 'done';
  readonly onInput: (value: string) => void;
}

function AuthField(props: AuthFieldProps) {
  const errorId = `${props.id}-error`;
  return <div class="space-y-1.5">
    <label for={props.id} class="block text-xs font-medium leading-[1.35] text-muted-foreground">{props.label}</label>
    <div data-slot="input-group" class={FIELD_SHELL_CLASS}>
      <span class="sg-input-scale-slot">
        <input id={props.id} name={props.name} type={props.type} data-slot="input" aria-required="true" disabled={props.disabled} autoComplete={props.autoComplete} enterKeyHint={props.enterKeyHint} autoCorrect="off" autoCapitalize="none" spellcheck={false} aria-invalid={Boolean(props.describedBy)} aria-describedby={props.describedBy} value={props.value} class={INPUT_CLASS} onInput={(event) => props.onInput(event.currentTarget.value)} />
      </span>
    </div>
    <p id={errorId} class="sg-text-pretty empty:hidden text-xs leading-[1.4] text-(--sg-danger)">{props.error}</p>
  </div>;
}

function fieldId(field: LoginField): string {
  return field === 'username' ? 'auth-user' : field === 'password' ? 'auth-pass' : 'auth-otp';
}

function descriptionId(state: LoginMachineState, field: LoginField): string | undefined {
  const error = state.fieldErrors[field];
  if (!error) return undefined;
  if (error.endsWith('_required')) return `${fieldId(field)}-error`;
  return 'auth-error';
}

function fieldErrorText(lang: LangCode, error?: LoginErrorCode): string {
  if (error === 'username_required') return bilingual(lang, '请输入用户名。', 'Enter your username.');
  if (error === 'password_required') return bilingual(lang, '请输入密码。', 'Enter your password.');
  if (error === 'two_factor_required') return bilingual(lang, '请输入两步验证码。', 'Enter your two-factor code.');
  return '';
}

function errorText(lang: LangCode, error: LoginErrorCode | null): string {
  if (!error || error === 'username_required' || error === 'password_required' || error === 'two_factor_required') return '';
  const messages: Record<Exclude<LoginErrorCode, 'username_required' | 'password_required' | 'two_factor_required'>, readonly [string, string]> = {
    invalid_credentials: ['用户名或密码不正确。', 'The username or password is incorrect.'],
    '2fa_invalid': ['验证码无效。', 'Invalid two-factor code.'],
    password_disabled: ['此站点已禁用密码登录。', 'This site has disabled password sign-in.'],
    rate_limited: ['登录请求过多，请稍后重试。', 'Too many sign-in requests. Try again later.'],
    timeout: ['登录请求超时，请重试。', 'The sign-in request timed out. Try again.'],
    server_error: ['服务器暂时无法处理登录，请稍后重试。', 'The server could not complete sign-in. Try again later.'],
    network_error: ['无法连接服务器，请检查网络后重试。', 'Could not reach the server. Check your connection and try again.'],
    protocol_error: ['服务器返回了无法识别的登录响应。', 'The server returned an unrecognized sign-in response.'],
  };
  const message = messages[error];
  return bilingual(lang, message[0], message[1]);
}

export default AuthModal;
