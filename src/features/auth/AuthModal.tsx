import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { bilingual } from '../../core/i18n';
import { login as loginKomari } from '../../core/komari';
import type { LangCode } from '../../core/types';
import { Icon } from '../../ui/icons';
import { clearTactileError, showTactileError, tactileActivation, TactileButton, vibrateTap } from '../../ui/tactile';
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

export interface AuthModalProps {
  readonly open: boolean;
  readonly lang?: LangCode;
  readonly secure?: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly authenticate?: typeof loginKomari;
  readonly onAuthenticated?: () => void | Promise<void>;
}

const INPUT_CLASS = 'rounded-lg border transition-colors h-9 w-full px-3 text-xs outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';

export function AuthModal({
  open,
  lang = 'zh-CN',
  secure = typeof window === 'undefined' || window.isSecureContext !== false,
  onOpenChange,
  authenticate = loginKomari,
  onAuthenticated,
}: AuthModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const fieldsRef = useRef<HTMLDivElement>(null);
  const invokerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  const stateRef = useRef<LoginMachineState>(createLoginState());
  const [state, setState] = useState(stateRef.current);

  onOpenChangeRef.current = onOpenChange;
  const replaceState = (next: LoginMachineState): void => {
    stateRef.current = next;
    setState(next);
  };
  const edit = (field: LoginField, value: string): void => {
    replaceState(editLoginField(stateRef.current, field, value));
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open) {
      if (!wasOpenRef.current) {
        invokerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      }
      if (!dialog.open) {
        try {
          if (typeof dialog.showModal === 'function') dialog.showModal();
          else dialog.setAttribute('open', '');
        } catch {
          dialog.setAttribute('open', '');
        }
      }
      requestAnimationFrame(() => {
        const target = stateRef.current.showTwoFactor
          ? document.getElementById('auth-otp')
          : document.getElementById('auth-user');
        if (target instanceof HTMLInputElement) target.focus();
      });
    } else if (wasOpenRef.current) {
      if (dialog.open) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      }
      dialog.returnValue = '';
      clearTactileError(fieldsRef.current ?? dialog);
      replaceState(createLoginState());
      invokerRef.current?.focus();
      invokerRef.current = null;
    }
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const form = formRef.current;
    if (!dialog || !form) return;
    let pressedOutside = false;
    const outside = (event: PointerEvent): boolean => {
      if (form.contains(event.target instanceof Node ? event.target : null)) return false;
      const rect = form.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return true;
      return event.clientX < rect.left || event.clientX > rect.right
        || event.clientY < rect.top || event.clientY > rect.bottom;
    };
    const cancel = (event: Event): void => {
      event.preventDefault();
      onOpenChangeRef.current(false);
    };
    const close = (): void => {
      dialog.returnValue = '';
      onOpenChangeRef.current(false);
    };
    const pointerDown = (event: PointerEvent): void => { pressedOutside = outside(event); };
    const pointerUp = (event: PointerEvent): void => {
      if (pressedOutside && outside(event)) onOpenChangeRef.current(false);
      pressedOutside = false;
    };
    dialog.addEventListener('cancel', cancel);
    dialog.addEventListener('close', close);
    dialog.addEventListener('pointerdown', pointerDown);
    dialog.addEventListener('pointerup', pointerUp);
    return () => {
      dialog.removeEventListener('cancel', cancel);
      dialog.removeEventListener('close', close);
      dialog.removeEventListener('pointerdown', pointerDown);
      dialog.removeEventListener('pointerup', pointerUp);
      clearTactileError(fieldsRef.current ?? dialog);
    };
  }, []);

  useEffect(() => {
    const field = state.focusIntent;
    if (!field) return;
    document.getElementById(fieldId(field))?.focus();
    replaceState(consumeLoginFocus(stateRef.current));
  }, [state.focusIntent]);

  const submit: JSX.SubmitEventHandler<HTMLFormElement> = async (event) => {
    event.preventDefault();
    if (!secure) return;
    const attempt = beginLoginSubmission(stateRef.current);
    replaceState(attempt.state);
    if (!attempt.accepted || attempt.ticket === null || !attempt.credentials) return;
    const submitter = event.submitter instanceof HTMLButtonElement ? event.submitter : null;
    const touched = tactileActivation(submitter);
    const { status } = await authenticate(attempt.credentials);
    const settled = resolveLoginSubmission(stateRef.current, attempt.ticket, status);
    replaceState(settled);
    if (status === 'success') {
      if (touched) vibrateTap();
      await onAuthenticated?.();
      onOpenChangeRef.current(false);
    } else if (settled.result === status && status !== '2fa_required') {
      showTactileError(fieldsRef.current ?? formRef.current ?? document.body, touched);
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
      data-open={String(open)}
      closedby="any"
      aria-labelledby="auth-title"
      class="sg-native-dialog"
    >
      <form
        ref={formRef}
        id="auth-dialog"
        method="dialog"
        data-slot="dialog-content"
        class="km-login-dialog bg-popover w-full max-w-sm rounded-lg p-5"
        onSubmit={submit}
      >
        <div class="sg-sheet-handle-bar" aria-hidden="true"><span class="sg-sheet-handle" /></div>
        <div class="sg-sheet-drag-head flex items-center justify-between gap-3">
          <h1 id="auth-title" class="text-sm font-semibold tracking-tight">
            {bilingual(lang, '登录 Komari', 'Sign in to Komari')}
          </h1>
          <TactileButton type="button" class="sg-touch-close rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-7 w-7 shrink-0 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" aria-label={bilingual(lang, '关闭', 'Close')} onClick={() => onOpenChangeRef.current(false)}>
            <Icon name="close" class="h-4 w-4" />
          </TactileButton>
        </div>
        <div ref={fieldsRef} id="auth-fields" class="mt-4 space-y-3">
          <AuthField id="auth-user" name="username" type="text" label={bilingual(lang, '用户名', 'Username')} value={state.values.username} error={fieldErrorText(lang, state.fieldErrors.username)} describedBy={descriptionId(state, 'username')} disabled={!secure} autoComplete="username" enterKeyHint="next" onInput={(value) => edit('username', value)} />
          <AuthField id="auth-pass" name="password" type="password" label={bilingual(lang, '密码', 'Password')} value={state.values.password} error={fieldErrorText(lang, state.fieldErrors.password)} describedBy={descriptionId(state, 'password')} disabled={!secure} autoComplete="current-password" enterKeyHint={state.showTwoFactor ? 'next' : 'done'} onInput={(value) => edit('password', value)} />
          <div id="auth-otp-field" hidden={!state.showTwoFactor} class="space-y-1.5">
            <label for="auth-otp" class="block text-[11px] font-medium text-muted-foreground">{bilingual(lang, '两步验证码', 'Two-factor code')}</label>
            <input id="auth-otp" name="twoFactorCode" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required={state.showTwoFactor} disabled={!secure || !state.showTwoFactor} aria-invalid={Boolean(state.fieldErrors.twoFactorCode)} aria-describedby={descriptionId(state, 'twoFactorCode')} value={state.values.twoFactorCode} class={INPUT_CLASS} onInput={(event) => edit('twoFactorCode', event.currentTarget.value)} />
            <p id="auth-otp-error" class="empty:hidden text-xs text-(--sg-danger)">{fieldErrorText(lang, state.fieldErrors.twoFactorCode)}</p>
          </div>
          <p id="auth-error" role="alert" class="empty:sr-only text-xs text-(--sg-danger)">{formError}</p>
          <p id="auth-status" role="status" class="empty:sr-only text-xs text-muted-foreground">
            {state.submitting ? bilingual(lang, '正在登录…', 'Signing in…') : ''}
          </p>
        </div>
        <div class="mt-5 flex items-center justify-end gap-2">
          <TactileButton type="button" class="rounded-lg border border-transparent inline-flex h-8 items-center justify-center px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={() => onOpenChangeRef.current(false)}>{bilingual(lang, '取消', 'Cancel')}</TactileButton>
          <TactileButton id="btn-auth-submit" type="submit" tactile="error" disabled={!secure || state.submitting} class="rounded-lg border border-transparent bg-primary text-primary-foreground inline-flex h-8 items-center justify-center gap-1.5 px-3.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)">
            <Icon name="log-in" class="h-3.5 w-3.5" />
            {bilingual(lang, '登录', 'Sign in')}
          </TactileButton>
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
    <label for={props.id} class="block text-[11px] font-medium text-muted-foreground">{props.label}</label>
    <input id={props.id} name={props.name} type={props.type} required disabled={props.disabled} autoComplete={props.autoComplete} enterKeyHint={props.enterKeyHint} autoCorrect="off" autoCapitalize="none" spellcheck={false} aria-invalid={Boolean(props.describedBy)} aria-describedby={props.describedBy} value={props.value} class={INPUT_CLASS} onInput={(event) => props.onInput(event.currentTarget.value)} />
    <p id={errorId} class="empty:hidden text-xs text-(--sg-danger)">{props.error}</p>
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
