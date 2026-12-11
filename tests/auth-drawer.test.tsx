import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CACHED_LOADING_EFFECT_KEY, DEFAULT_PREFERENCES, PREFERENCES_KEY } from '../src/core/preferences';
import { displayOverrides, effectiveSettings, initializeRuntime, loggedIn, nodes, resetStoreForTest, siteDisplayDefaults, siteSettings } from '../src/core/store';
import type {
  LoginResultStatus,
  NormalizedNode,
  SiteManagedSettings,
} from '../src/core/types';
import type * as LoadingControllerModule from '../src/canvas/loading-controller';
import type * as KomariModule from '../src/core/komari';
import {
  beginLoginSubmission,
  createLoginState,
  editLoginField,
  resolveLoginSubmission,
} from '../src/features/auth/loginMachine';
import { AuthModal } from '../src/features/auth/AuthModal';
import { ThemeDrawer } from '../src/features/drawer/ThemeDrawer';
import { HERO_REPLAY_EVENT } from '../src/features/header/HeroWordmark';
import { bindTactileControls } from '../src/ui/tactile';

const saveSettings = vi.hoisted(() => vi.fn<typeof KomariModule.saveThemeSettings>());
vi.mock('../src/core/komari', async (importOriginal) => ({
  ...await importOriginal<typeof KomariModule>(),
  saveThemeSettings: saveSettings,
}));

const preview = vi.hoisted(() => ({
  destroy: vi.fn(),
  mount: vi.fn(),
}));

vi.mock('../src/canvas/loading-controller', async (importOriginal) => {
  const actual = await importOriginal<typeof LoadingControllerModule>();
  preview.mount.mockImplementation(() => ({
    destroy: preview.destroy,
  }));
  return { ...actual, mountLoadingEffectPreviews: preview.mount };
});

const ALL_RESULTS: readonly LoginResultStatus[] = [
  'success',
  'invalid_credentials',
  '2fa_required',
  '2fa_invalid',
  'password_disabled',
  'rate_limited',
  'timeout',
  'server_error',
  'network_error',
  'protocol_error',
];

function validLoginState() {
  let state = createLoginState();
  state = editLoginField(state, 'username', 'admin');
  return editLoginField(state, 'password', 'secret');
}

function node(uuid = 'node-1', name = 'Tokyo'): NormalizedNode {
  return {
    uuid, name, region: 'JP', flag: '🇯🇵', group: 'Asia', city: 'Tokyo', lng: 139, lat: 35,
    os: 'Linux', kernel: '6.1', virt: 'KVM', arch: 'arm64', cpu_name: 'CPU', cores: 4,
    physicalCores: 4, gpuName: '', public_remark: '', online: true, hasTelemetry: true,
    updatedAt: null, weight: 1, tags: [], price: 'USD 12', billingAmount: 'USD 12',
    billingCycleDays: 30, autoRenewal: true, expiredDate: '2030-01-01', expireDays: 5,
    uptimeSec: 1_000, cpu: 20, ramUsed: 1, ramTotal: 2, diskUsed: 1, diskTotal: 4,
    swapUsedGB: 0, swapTotalGB: 0, netIn: 2, netOut: 3,
    trafficUsedTB: 0.2, trafficLimitTB: 1, totalUpGB: 4, totalDownGB: 5,
    load: 0.2, load5: 0.1, load15: 0.1, temp: 40, proc: 10, tcp: 2, udp: 1,
  };
}

const SITE_SETTINGS: SiteManagedSettings = {
  hero_title: 'Komari Pane',
  featured_nodes: [],
  site_notice: '',
  loading_effect: 'drive',
  featured_ping_tasks: new Map([[8, 1], [4, 0]]),
};

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem(key: string): string | null { return this.values.get(key) ?? null; }
  setItem(key: string, value: string): void { this.values.set(key, value); }
  clear(): void { this.values.clear(); }
}

let storage: MemoryStorage;

const drawerProps = {
  open: true,
  mapOverlapMode: 'cluster' as const,
  onOpenChange: vi.fn(),
  onMapOverlapModeChange: vi.fn(),
};

function deferredValue<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  initializeRuntime({ target: null, storage });
  siteSettings.value = SITE_SETTINGS;
  siteDisplayDefaults.value = { view: 'table', show_world_map: false };
  displayOverrides.value = { ...DEFAULT_PREFERENCES };
  nodes.value = [node()];
  saveSettings.mockReset().mockResolvedValue(true);
  drawerProps.onMapOverlapModeChange.mockClear();
  preview.destroy.mockClear();
  preview.mount.mockClear();
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    if (!this.isConnected || this.closest('[hidden]')) return [] as unknown as DOMRectList;
    return [new DOMRect(0, 0, 1, 1)] as unknown as DOMRectList;
  });
  drawerProps.onOpenChange.mockClear();
});

afterEach(() => {
  cleanup();
  resetStoreForTest();
  vi.useRealTimers();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('login state machine', () => {
  for (const result of ALL_RESULTS) {
    it(`settles the ${result} result`, () => {
      const submission = beginLoginSubmission(validLoginState());
      expect(submission.credentials).not.toBeNull();
      const settled = resolveLoginSubmission(submission.state, submission.state.submissionId!, result);
      expect(settled.submissionId).toBeNull();
      expect(settled.result).toBe(result);
      if (result === '2fa_required' || result === '2fa_invalid') {
        expect(settled.showTwoFactor).toBe(true);
        expect(settled.focusIntent).toBe('twoFactorCode');
      }
    });
  }

  it('validates missing fields and refuses duplicate submissions', () => {
    const missing = beginLoginSubmission(createLoginState());
    expect(missing.credentials).toBeNull();
    expect(missing.state.fieldErrors).toEqual({
      username: 'username_required',
      password: 'password_required',
    });
    expect(missing.state.focusIntent).toBe('username');

    const first = beginLoginSubmission(validLoginState());
    const duplicate = beginLoginSubmission(first.state);
    expect(duplicate.credentials).toBeNull();
    expect(duplicate.state).toBe(first.state);
  });

  it('clears only errors associated with the edited field', () => {
    const first = beginLoginSubmission(validLoginState());
    const credentialsError = resolveLoginSubmission(first.state, first.state.submissionId!, 'invalid_credentials');
    const unrelatedEdit = editLoginField(credentialsError, 'twoFactorCode', '123456');
    expect(unrelatedEdit.formError).toBe('invalid_credentials');
    expect(unrelatedEdit.fieldErrors.username).toBe('invalid_credentials');

    const relatedEdit = editLoginField(unrelatedEdit, 'username', 'root');
    expect(relatedEdit.formError).toBeNull();
    expect(relatedEdit.fieldErrors).toEqual({});

    const requested = beginLoginSubmission(validLoginState());
    const factorRequest = resolveLoginSubmission(
      requested.state,
      requested.state.submissionId!,
      '2fa_required',
    );
    const withCode = editLoginField(factorRequest, 'twoFactorCode', '000000');
    const factorSubmit = beginLoginSubmission(withCode);
    const factorError = resolveLoginSubmission(factorSubmit.state, factorSubmit.state.submissionId!, '2fa_invalid');
    expect(editLoginField(factorError, 'password', 'changed').formError).toBe('2fa_invalid');
    expect(editLoginField(factorError, 'twoFactorCode', '123456').formError).toBeNull();

    const timeoutSubmit = beginLoginSubmission(validLoginState());
    const timeout = resolveLoginSubmission(timeoutSubmit.state, timeoutSubmit.state.submissionId!, 'timeout');
    expect(editLoginField(timeout, 'password', 'new').formError).toBeNull();
  });
});

describe('AuthModal', () => {
  it('preserves the two-layer dialog contract', async () => {
    const { container } = render(<AuthModal open lang="en" onOpenChange={vi.fn()} />);
    const outer = container.querySelector<HTMLDialogElement>('#auth-modal');
    const inner = outer?.querySelector<HTMLFormElement>('#auth-dialog');
    expect(outer?.getAttribute('closedby')).toBe('any');
    await waitFor(() => expect(outer?.dataset.open).toBe('true'));
    expect(outer?.classList.contains('sg-native-dialog')).toBe(true);
    expect(inner?.method).toBe('dialog');
    expect(inner?.dataset.slot).toBe('dialog-content');
    expect(inner?.classList.contains('km-login-dialog')).toBe(true);
    expect(inner?.classList.contains('bg-popover')).toBe(true);
  });

  it('expands and focuses 2FA, reports invalid codes, and does not double-submit', async () => {
    const authenticate = vi.fn(async () => ({ status: '2fa_required' as const }));
    const { container, rerender } = render(<AuthModal open lang="en" onOpenChange={vi.fn()} authenticate={authenticate} />);
    fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'admin' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    const form = container.querySelector<HTMLFormElement>('#auth-dialog') as HTMLFormElement;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(authenticate).toHaveBeenCalledTimes(1);
    await waitFor(() => expect((screen.getByLabelText('Two-factor code') as HTMLInputElement).disabled).toBe(false));
    expect(document.querySelector('#auth-fields')?.classList.contains('sg-tactile-error')).toBe(false);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Two-factor code')));

    const secondAuthenticate = vi.fn(async () => ({ status: '2fa_invalid' as const }));
    rerender(<AuthModal open lang="en" onOpenChange={vi.fn()} authenticate={secondAuthenticate} />);
    fireEvent.input(screen.getByLabelText('Two-factor code'), { target: { value: '000000' } });
    fireEvent.submit(form);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Invalid two-factor code.'));
    expect(screen.getByLabelText('Two-factor code').getAttribute('aria-describedby')).toBe('auth-error');
    expect(document.querySelector('#auth-fields')?.classList.contains('sg-tactile-error')).toBe(true);
  });

  it('returns focus and resets transient form state when closed', async () => {
    const invoker = document.createElement('button');
    document.body.append(invoker);
    invoker.focus();
    const { rerender } = render(<AuthModal open lang="en" onOpenChange={vi.fn()} />);
    fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'admin' } });
    rerender(<AuthModal open={false} lang="en" onOpenChange={vi.fn()} />);
    await waitFor(() => expect(document.activeElement).toBe(invoker));
    rerender(<AuthModal open lang="en" onOpenChange={vi.fn()} />);
    expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('');
  });

  it('returns focus to an explicit invoker when body was active on open', () => {
    vi.useFakeTimers();
    const invoker = document.createElement('button');
    document.body.append(invoker);
    const view = render(<AuthModal open invoker={invoker} lang="en" onOpenChange={vi.fn()} />);
    view.rerender(<AuthModal open={false} invoker={invoker} lang="en" onOpenChange={vi.fn()} />);
    vi.runAllTimers();
    expect(document.activeElement).toBe(invoker);
  });

  it('skips a hidden desktop admin link after login and focuses the visible Dock admin link', async () => {
    vi.useFakeTimers();
    const invoker = document.createElement('button');
    const desktopAdmin = document.createElement('a');
    const dockAdmin = document.createElement('a');
    invoker.id = 'dock-btn-auth';
    desktopAdmin.id = 'btn-admin';
    desktopAdmin.href = '/admin';
    desktopAdmin.hidden = true;
    dockAdmin.id = 'dock-btn-admin';
    dockAdmin.href = '/admin';
    dockAdmin.className = 'sg-dock-item';
    document.body.append(invoker);
    const authenticate = async () => {
      invoker.remove();
      document.body.append(desktopAdmin, dockAdmin);
      return { status: 'success' as const };
    };
    const props = { invoker, lang: 'en' as const, authenticate };
    const onOpenChange = (open: boolean) => view.rerender(<AuthModal open={open} {...props} onOpenChange={onOpenChange} />);
    const view = render(<AuthModal open {...props} onOpenChange={onOpenChange} />);
    fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'admin' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'fixture-only' } });
    await act(async () => { fireEvent.submit(view.container.querySelector<HTMLFormElement>('#auth-dialog')!); });
    vi.runAllTimers();
    expect(document.activeElement).toBe(dockAdmin);
    expect(document.activeElement).not.toBe(desktopAdmin);
  });

  it('routes a real empty submit through field validation and keeps the legacy input hooks', () => {
    const { container } = render(<AuthModal open lang="en" onOpenChange={vi.fn()} />);
    const form = container.querySelector<HTMLFormElement>('#auth-dialog') as HTMLFormElement;
    fireEvent.submit(form);
    expect(form.noValidate).toBe(true);
    expect(screen.getByText('Enter your username.')).not.toBeNull();
    expect(screen.getByText('Enter your password.')).not.toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('Username'));
    expect(container.querySelector('#auth-fields')?.classList.contains('sg-tactile-error')).toBe(true);
    const authInputs = [...container.querySelectorAll<HTMLInputElement>('input[data-slot="input"]')];
    expect(authInputs).toHaveLength(3);
    for (const field of authInputs) {
      expect(field.parentElement?.classList.contains('sg-input-scale-slot')).toBe(true);
      expect(field.parentElement?.parentElement?.dataset.slot).toBe('input-group');
    }
    expect(container.querySelector('input[required]')).toBeNull();
    expect(container.querySelector('#btn-auth-cancel')).not.toBeNull();
    expect(container.querySelector('#btn-auth-submit')?.getAttribute('data-tactile')).toBe('error');
  });

  it.each([
    ['invalid_credentials', [30, 50, 30, 50, 40]],
    ['network_error', null],
    ['2fa_required', null],
    ['success', 6],
  ] as const)('gives only the original result feedback for a touched %s', async (status, pulse) => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { maxTouchPoints: 1, vibrate });
    const release = bindTactileControls();
    try {
      const pending = deferredValue<{ status: typeof status }>();
      const authenticate = vi.fn(() => pending.promise);
      render(<AuthModal open lang="en" authenticate={authenticate} onOpenChange={vi.fn()} />);
      fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'admin' } });
      fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'secret' } });
      const button = screen.getByRole('button', { name: 'Sign in' });
      for (const type of ['pointerdown', 'pointerup', 'click']) {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, detail: type === 'click' ? 1 : 0 });
        Object.defineProperties(event, {
          isTrusted: { value: true }, pointerId: { value: 1 }, pointerType: { value: 'touch' },
        });
        fireEvent(button, event);
      }
      expect(authenticate).toHaveBeenCalledOnce();
      expect(vibrate).not.toHaveBeenCalled();
      await act(async () => { pending.resolve({ status }); });
      expect(vibrate.mock.calls).toEqual(pulse === null ? [] : [[pulse]]);
    } finally { release(); }
  });

  for (const status of ['invalid_credentials', '2fa_required', 'success'] as const) {
    it.each([false, true])(`drops a stale ${status} response across a new presentation (native close first: %s)`, async (native) => {
      const pending = deferredValue<{ status: typeof status }>();
      const authenticate = vi.fn(() => pending.promise);
      const onOpenChange = vi.fn();
      const view = render(<AuthModal open lang="en" onOpenChange={onOpenChange} authenticate={authenticate} />);
      fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'admin' } });
      fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'secret' } });
      fireEvent.submit(view.container.querySelector<HTMLFormElement>('#auth-dialog') as HTMLFormElement);
      const dialog = view.container.querySelector<HTMLDialogElement>('#auth-modal')!;
      if (native) {
        vi.spyOn(dialog, 'close').mockImplementationOnce(() => dialog.removeAttribute('open'));
        dialog.close();
      }
      if (!native) view.rerender(<AuthModal open={false} lang="en" onOpenChange={onOpenChange} authenticate={authenticate} />);
      view.rerender(<AuthModal open lang="en" presentation={{ invoker: null }} onOpenChange={onOpenChange} authenticate={authenticate} />);
      if (native) await act(async () => { dialog.dispatchEvent(new Event('close')); });
      await act(async () => { pending.resolve({ status }); });
      expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('');
      expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
      expect((screen.getByLabelText('Two-factor code') as HTMLInputElement).disabled).toBe(true);
      expect(screen.getByRole('alert').textContent).toBe('');
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
    });
  }

  it('keeps the mobile form intact until its 400ms exit animation finishes', async () => {
    vi.useFakeTimers();
    const stage = document.createElement('div');
    stage.id = 'sg-stage';
    stage.dataset.mobileApp = 'true';
    document.body.append(stage);
    const props = { lang: 'en' as const, onOpenChange: vi.fn() };
    const view = render(<AuthModal open {...props} />, { container: stage });
    const dialog = view.container.querySelector<HTMLDialogElement>('#auth-modal') as HTMLDialogElement;
    const panel = view.container.querySelector<HTMLFormElement>('#auth-dialog') as HTMLFormElement;
    const outer = deferredValue<void>();
    const inner = deferredValue<void>();
    window.setTimeout(outer.resolve, 200);
    window.setTimeout(inner.resolve, 400);
    vi.spyOn(dialog, 'getAnimations').mockReturnValue([
      { effect: { target: dialog }, finished: outer.promise } as unknown as Animation,
      { effect: { target: panel }, finished: inner.promise } as unknown as Animation,
    ]);
    const username = screen.getByLabelText('Username') as HTMLInputElement;
    fireEvent.input(username, { target: { value: 'held during exit' } });
    const close = vi.spyOn(dialog, 'close');
    view.rerender(<AuthModal open={false} {...props} />);
    expect(dialog.dataset.open).toBe('false');
    expect(panel.inert).toBe(true);
    expect(username.value).toBe('held during exit');
    await vi.advanceTimersByTimeAsync(170);
    expect(close).not.toHaveBeenCalled();
    expect(dialog.open).toBe(true);
    await vi.advanceTimersByTimeAsync(30);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(close).toHaveBeenCalledOnce();
    expect(dialog.open).toBe(false);
    await vi.advanceTimersByTimeAsync(20);
    expect(username.value).toBe('');
  });

  it('focuses the close button in an iOS sheet but still focuses the 2FA field', async () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(performance.now());
      return 1;
    });
    const stage = document.createElement('div');
    const main = document.createElement('main');
    const mount = document.createElement('div');
    stage.id = 'sg-stage';
    stage.dataset.mobileApp = 'true';
    stage.dataset.iosSafari = 'true';
    stage.append(main, mount);
    document.body.append(stage);
    const authenticate = vi.fn(async () => ({ status: '2fa_required' as const }));
    render(<AuthModal open lang="en" onOpenChange={vi.fn()} authenticate={authenticate} />, { container: mount });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' }));
    fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'admin' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'secret' } });
    fireEvent.submit(mount.querySelector<HTMLFormElement>('#auth-dialog') as HTMLFormElement);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Two-factor code')));
  });

  it.each([
    [0, 695, 363, 1],
    [310, 695, 363, 1],
    [133, 420, 219.58, 1.65],
  ])('reveals the iOS code and returns to page position %i (viewport %i → %i, scale %s)', async (origin, innerHeight, keyboardHeight, scale) => {
    let rootY = origin;
    let viewportHeight = innerHeight;
    const viewport = new EventTarget();
    Object.defineProperties(viewport, {
      height: { get: () => viewportHeight },
      pageTop: { get: () => rootY },
      scale: { get: () => scale },
    });
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('innerHeight', innerHeight);
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => rootY);
    const scrollPage = vi.spyOn(window, 'scrollTo').mockImplementation((_, top) => {
      rootY = top!;
    });
    const stage = document.createElement('div');
    stage.id = 'sg-stage';
    stage.dataset.mobileApp = stage.dataset.iosSafari = 'true';
    const invoker = document.createElement('button');
    const mount = document.createElement('div');
    stage.append(invoker, mount);
    document.body.append(stage);
    const props = { invoker, lang: 'en' as const, onOpenChange: vi.fn(),
      authenticate: vi.fn(async () => ({ status: '2fa_required' as const })) };
    const view = render(<AuthModal open {...props} />, { container: mount });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close' })));
    fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'fixture' } });
    fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'fixture' } });
    const form = mount.querySelector<HTMLFormElement>('#auth-dialog')!;
    fireEvent.submit(form);
    const otp = screen.getByLabelText('Two-factor code');
    await waitFor(() => expect(document.activeElement).toBe(otp));
    vi.spyOn(form, 'scrollHeight', 'get').mockReturnValue(391);
    vi.spyOn(form, 'clientHeight', 'get').mockReturnValue(327);

    viewport.dispatchEvent(new Event('resize')); // The scaled viewport still fills the layout without a keyboard.
    expect(form.scrollTop).toBe(0);
    viewportHeight = keyboardHeight;
    rootY = origin + 250; // Safari's initial keyboard pan.
    viewport.dispatchEvent(new Event('resize'));
    expect(form.scrollTop).toBe(64);
    expect(scrollPage).not.toHaveBeenCalled();
    form.scrollTop = 24; // Leave the user's panel scroll alone when only the viewport position changes.
    viewport.dispatchEvent(new Event('scroll'));
    expect(form.scrollTop).toBe(24);

    viewportHeight = innerHeight;
    viewport.dispatchEvent(new Event('resize'));
    expect(rootY).toBe(origin);

    rootY = origin + 90;
    viewport.dispatchEvent(new Event('scroll')); // User pans after dismissing the keyboard.
    view.rerender(<AuthModal open={false} {...props} />);
    await waitFor(() => expect(document.activeElement).toBe(invoker));
    expect(rootY).toBe(origin + 90);
  });
});

describe('ThemeDrawer', () => {
  it('preserves the two-layer drawer contract and hides managed controls while logged out', async () => {
    const { container } = render(<ThemeDrawer {...drawerProps} />);
    const outer = container.querySelector<HTMLDialogElement>('#managed-drawer');
    const panel = outer?.querySelector<HTMLElement>('#managed-drawer-panel');
    await waitFor(() => expect(outer?.dataset.open).toBe('true'));
    expect(outer?.classList.contains('sg-native-dialog')).toBe(true);
    expect(panel?.tagName).toBe('ASIDE');
    expect(panel?.dataset.slot).toBe('drawer-content');
    expect(panel?.classList.contains('bg-popover')).toBe(true);
    const wordmark = screen.getByRole('switch', { name: '顶部标语' });
    fireEvent.click(wordmark);
    expect(wordmark.getAttribute('aria-checked')).toBe('false');
    expect(screen.queryByLabelText('顶部标语', { selector: 'input' })).toBeNull();
    expect(screen.queryByText('置顶服务器')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(saveSettings).not.toHaveBeenCalled();
  });

  it('light-dismisses outside the panel even when closedBy is supported', async () => {
    const prototype = HTMLDialogElement.prototype as HTMLDialogElement & { closedBy?: string };
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'closedBy');
    Object.defineProperty(prototype, 'closedBy', { configurable: true, writable: true, value: 'any' });
    try {
      const onOpenChange = vi.fn();
      const { container } = render(<ThemeDrawer {...drawerProps} onOpenChange={onOpenChange} />);
      const dialog = container.querySelector<HTMLDialogElement>('#managed-drawer') as HTMLDialogElement;
      const panel = container.querySelector<HTMLElement>('#managed-drawer-panel') as HTMLElement;
      await waitFor(() => expect(dialog.open).toBe(true));
      fireEvent.pointerDown(panel);
      fireEvent.pointerUp(panel);
      expect(onOpenChange).not.toHaveBeenCalled();
      fireEvent.pointerDown(dialog);
      fireEvent.pointerUp(dialog);
      expect(onOpenChange).toHaveBeenCalledOnce();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    } finally {
      if (descriptor) Object.defineProperty(prototype, 'closedBy', descriptor);
      else Reflect.deleteProperty(prototype, 'closedBy');
    }
  });

  it('updates the title live and coalesces writes even if the drawer closes before the deadline', async () => {
    vi.useFakeTimers();
    loggedIn.value = true;
    const view = render(<ThemeDrawer {...drawerProps} />);
    const title = screen.getByLabelText('顶部标语', { selector: 'input' });
    expect(title.parentElement?.classList.contains('sg-input-scale-slot')).toBe(true);
    expect(title.parentElement?.parentElement?.id).toBe('hero-title-input-wrap');
    const pinnedSearch = screen.getByLabelText('筛选服务器', { selector: 'input' });
    expect(pinnedSearch.parentElement?.classList.contains('sg-input-scale-slot')).toBe(true);
    expect(pinnedSearch.parentElement?.parentElement?.dataset.slot).toBe('input-group');
    const replay = vi.fn();
    window.addEventListener(HERO_REPLAY_EVENT, replay, { once: true });
    fireEvent.input(title, { target: { value: 'Fleet' } });
    await vi.advanceTimersByTimeAsync(200);
    fireEvent.input(title, { target: { value: 'Fleet Pane' } });
    expect(siteSettings.peek().hero_title).toBe('Fleet Pane');
    fireEvent.keyDown(title, { key: 'Enter' });
    expect(replay).toHaveBeenCalledOnce();
    view.rerender(<ThemeDrawer {...drawerProps} open={false} />);
    await vi.advanceTimersByTimeAsync(449);
    expect(saveSettings).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(saveSettings.mock.calls.map(([changes]) => changes)).toEqual([{ hero_title: 'Fleet Pane' }]);
  });

  it('restores site defaults by clearing visitor overrides', () => {
    storage.setItem(PREFERENCES_KEY, JSON.stringify({
      displayOverrides: { view: 'card', show_world_map: true },
      appearance: 'dark',
    }));
    render(<ThemeDrawer {...drawerProps} />);
    fireEvent.click(screen.getByText('恢复站点默认'));
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? '{}')).toEqual({
      displayOverrides: {},
      appearance: 'dark',
      mapOverlapMode: 'cluster',
    });
    expect(screen.getByRole('switch', { name: '全球节点分布' }).getAttribute('aria-checked')).toBe('false');
    expect(effectiveSettings.value.view).toBe('table');
    expect(drawerProps.onMapOverlapModeChange).toHaveBeenLastCalledWith('cluster');
  });

  it('destroys loading preview controllers when closed and unmounted', () => {
    loggedIn.value = true;
    const { rerender, unmount } = render(<ThemeDrawer {...drawerProps} />);
    expect(preview.mount).toHaveBeenCalledTimes(1);
    rerender(<ThemeDrawer {...drawerProps} open={false} />);
    expect(preview.destroy).toHaveBeenCalledTimes(1);
    rerender(<ThemeDrawer {...drawerProps} open />);
    unmount();
    expect(preview.destroy).toHaveBeenCalledTimes(2);
  });

  it('disables the title editor when the wordmark is hidden', () => {
    loggedIn.value = true;
    const { container } = render(<ThemeDrawer {...drawerProps} />);
    fireEvent.click(screen.getByRole('switch', { name: '顶部标语' }));
    expect(container.querySelector<HTMLElement>('#hero-title-editor')?.inert).toBe(true);
  });

  it('keeps the selected effect and its cache on failure, then applies a successful write', async () => {
    loggedIn.value = true;
    const pending = deferredValue<boolean>();
    saveSettings.mockRejectedValueOnce(new Error('offline')).mockReturnValueOnce(pending.promise);
    const { container } = render(<ThemeDrawer {...drawerProps} />);
    const radar = container.querySelector<HTMLButtonElement>('[data-loading-effect="radar"]')!;
    fireEvent.click(radar);
    await screen.findByText('未能保存主题配置');
    expect(radar.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(radar);
    expect(storage.getItem(CACHED_LOADING_EFFECT_KEY)).toBeNull();
    expect(radar.getAttribute('aria-checked')).toBe('false');
    pending.resolve(true);
    await waitFor(() => expect(radar.getAttribute('aria-checked')).toBe('true'));
    expect(storage.getItem(CACHED_LOADING_EFFECT_KEY)).toBe('radar');
  });

  it('changes the map preference locally and writes row pins and clear without a separate save', () => {
    loggedIn.value = true;
    render(<ThemeDrawer {...drawerProps} />);
    fireEvent.click(screen.getByRole('button', { name: '微散开' }));
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? '{}').mapOverlapMode).toBe('spread');
    expect(saveSettings).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Tokyo'));
    expect(screen.getByRole('switch', { name: 'Tokyo' }).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '清空' }));
    expect(saveSettings.mock.calls.map(([changes]) => changes)).toEqual([{ featured_nodes: ['node-1'] }, { featured_nodes: [] }]);
    expect(screen.getByRole('switch', { name: 'Tokyo' }).getAttribute('aria-checked')).toBe('false');
  });
});
