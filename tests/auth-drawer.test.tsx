import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CACHED_LOADING_EFFECT_KEY, DEFAULT_PREFERENCES, PREFERENCES_KEY } from '../src/core/preferences';
import type {
  LoginResultStatus,
  NormalizedNode,
  RawThemeSettings,
  SiteManagedSettings,
} from '../src/core/types';
import type * as LoadingControllerModule from '../src/canvas/loading-controller';
import {
  beginLoginSubmission,
  createLoginState,
  editLoginField,
  resolveLoginSubmission,
} from '../src/features/auth/loginMachine';
import { AuthModal } from '../src/features/auth/AuthModal';
import { ThemeDrawer } from '../src/features/drawer/ThemeDrawer';

const preview = vi.hoisted(() => ({
  destroy: vi.fn(),
  redrawAll: vi.fn(),
  mount: vi.fn(),
}));

vi.mock('../src/canvas/loading-controller', async (importOriginal) => {
  const actual = await importOriginal<typeof LoadingControllerModule>();
  preview.mount.mockImplementation(() => ({
    destroy: preview.destroy,
    redrawAll: preview.redrawAll,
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
    swapUsed: 0, swapTotal: 0, swapUsedGB: 0, swapTotalGB: 0, netIn: 2, netOut: 3,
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
  loggedIn: false,
  nodes: [node()],
  settings: SITE_SETTINGS,
  displayPreferences: { ...DEFAULT_PREFERENCES },
  siteDefaults: { view: 'table' as const, show_world_map: false },
  onOpenChange: vi.fn(),
};

function deferredValue<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  preview.destroy.mockClear();
  preview.redrawAll.mockClear();
  preview.mount.mockClear();
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    if (!this.isConnected || this.closest('[hidden]')) return [] as unknown as DOMRectList;
    return [new DOMRect(0, 0, 1, 1)] as unknown as DOMRectList;
  });
  drawerProps.onOpenChange.mockClear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('login state machine', () => {
  for (const result of ALL_RESULTS) {
    it(`settles the ${result} result`, () => {
      const submission = beginLoginSubmission(validLoginState());
      expect(submission.accepted).toBe(true);
      const settled = resolveLoginSubmission(submission.state, submission.ticket as number, result);
      expect(settled.submitting).toBe(false);
      expect(settled.result).toBe(result);
      if (result === '2fa_required' || result === '2fa_invalid') {
        expect(settled.showTwoFactor).toBe(true);
        expect(settled.focusIntent).toBe('twoFactorCode');
      }
    });
  }

  it('validates missing fields and refuses duplicate submissions', () => {
    const missing = beginLoginSubmission(createLoginState());
    expect(missing.accepted).toBe(false);
    expect(missing.state.fieldErrors).toEqual({
      username: 'username_required',
      password: 'password_required',
    });
    expect(missing.state.focusIntent).toBe('username');

    const first = beginLoginSubmission(validLoginState());
    const duplicate = beginLoginSubmission(first.state);
    expect(duplicate.accepted).toBe(false);
    expect(duplicate.state).toBe(first.state);
  });

  it('clears only errors associated with the edited field', () => {
    const first = beginLoginSubmission(validLoginState());
    const credentialsError = resolveLoginSubmission(first.state, first.ticket as number, 'invalid_credentials');
    const unrelatedEdit = editLoginField(credentialsError, 'twoFactorCode', '123456');
    expect(unrelatedEdit.formError).toBe('invalid_credentials');
    expect(unrelatedEdit.fieldErrors.username).toBe('invalid_credentials');

    const relatedEdit = editLoginField(unrelatedEdit, 'username', 'root');
    expect(relatedEdit.formError).toBeNull();
    expect(relatedEdit.fieldErrors).toEqual({});

    const requested = beginLoginSubmission(validLoginState());
    const factorRequest = resolveLoginSubmission(
      requested.state,
      requested.ticket as number,
      '2fa_required',
    );
    const withCode = editLoginField(factorRequest, 'twoFactorCode', '000000');
    const factorSubmit = beginLoginSubmission(withCode);
    const factorError = resolveLoginSubmission(factorSubmit.state, factorSubmit.ticket as number, '2fa_invalid');
    expect(editLoginField(factorError, 'password', 'changed').formError).toBe('2fa_invalid');
    expect(editLoginField(factorError, 'twoFactorCode', '123456').formError).toBeNull();

    const timeoutSubmit = beginLoginSubmission(validLoginState());
    const timeout = resolveLoginSubmission(timeoutSubmit.state, timeoutSubmit.ticket as number, 'timeout');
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
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Two-factor code')));

    const secondAuthenticate = vi.fn(async () => ({ status: '2fa_invalid' as const }));
    rerender(<AuthModal open lang="en" onOpenChange={vi.fn()} authenticate={secondAuthenticate} />);
    fireEvent.input(screen.getByLabelText('Two-factor code'), { target: { value: '000000' } });
    fireEvent.submit(form);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Invalid two-factor code.'));
    expect(screen.getByLabelText('Two-factor code').getAttribute('aria-describedby')).toBe('auth-error');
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

  it('skips a hidden desktop admin link after login and focuses the visible Dock admin link', () => {
    vi.useFakeTimers();
    const invoker = document.createElement('button');
    const desktopAdmin = document.createElement('a');
    const dockAdmin = document.createElement('a');
    invoker.id = 'dock-btn-auth';
    desktopAdmin.href = '/admin';
    desktopAdmin.hidden = true;
    dockAdmin.href = '/admin';
    dockAdmin.className = 'sg-dock-item';
    document.body.append(invoker);
    const view = render(<AuthModal open invoker={invoker} lang="en" onOpenChange={vi.fn()} />);
    invoker.remove();
    document.body.append(desktopAdmin, dockAdmin);
    view.rerender(<AuthModal open={false} invoker={invoker} lang="en" onOpenChange={vi.fn()} />);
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
    expect(container.querySelectorAll('input[data-slot="input"]')).toHaveLength(3);
    expect(container.querySelector('input[required]')).toBeNull();
    expect(container.querySelector('#btn-auth-cancel')).not.toBeNull();
    expect(container.querySelector('#btn-auth-submit')?.getAttribute('data-tactile')).toBe('error');
  });

  for (const status of ['invalid_credentials', '2fa_required', 'success'] as const) {
    it.each([false, true])(`drops a stale ${status} response across a new presentation (native close first: %s)`, async (native) => {
      const pending = deferredValue<{ status: typeof status }>();
      const authenticate = vi.fn(() => pending.promise);
      const onOpenChange = vi.fn();
      const onAuthenticated = vi.fn();
      const view = render(<AuthModal open lang="en" onOpenChange={onOpenChange} onAuthenticated={onAuthenticated} authenticate={authenticate} />);
      fireEvent.input(screen.getByLabelText('Username'), { target: { value: 'admin' } });
      fireEvent.input(screen.getByLabelText('Password'), { target: { value: 'secret' } });
      fireEvent.submit(view.container.querySelector<HTMLFormElement>('#auth-dialog') as HTMLFormElement);
      const dialog = view.container.querySelector<HTMLDialogElement>('#auth-modal')!;
      if (native) {
        vi.spyOn(dialog, 'close').mockImplementationOnce(() => dialog.removeAttribute('open'));
        dialog.close();
      }
      if (!native) view.rerender(<AuthModal open={false} lang="en" onOpenChange={onOpenChange} onAuthenticated={onAuthenticated} authenticate={authenticate} />);
      view.rerender(<AuthModal open lang="en" presentation={{ invoker: null }} onOpenChange={onOpenChange} onAuthenticated={onAuthenticated} authenticate={authenticate} />);
      if (native) await act(async () => { dialog.dispatchEvent(new Event('close')); });
      await act(async () => { pending.resolve({ status }); });
      expect((screen.getByLabelText('Username') as HTMLInputElement).value).toBe('');
      expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
      expect((screen.getByLabelText('Two-factor code') as HTMLInputElement).disabled).toBe(true);
      expect(screen.getByRole('alert').textContent).toBe('');
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
      expect(onAuthenticated).toHaveBeenCalledTimes(status === 'success' ? 1 : 0);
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
    expect(screen.queryByText('站点内容')).toBeNull();
    expect(screen.queryByText('置顶服务器')).toBeNull();
    expect(screen.queryByText('保存主题配置')).toBeNull();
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

  it('saves manifest-compatible managed settings for logged-in administrators', async () => {
    const saveSettings = vi.fn(async (_changes: RawThemeSettings) => undefined);
    render(<ThemeDrawer {...drawerProps} loggedIn saveSettings={saveSettings} mobileWordmarkDefault />);
    fireEvent.input(screen.getByLabelText('顶部自定义标语'), { target: { value: 'Fleet Pane' } });
    fireEvent.input(screen.getByLabelText('公告'), { target: { value: '<strong>Ready</strong>' } });
    fireEvent.click(screen.getByRole('switch', { name: 'Tokyo' }));
    fireEvent.click(screen.getByText('保存主题配置'));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));
    expect(saveSettings).toHaveBeenCalledWith({
      hero_title: 'Fleet Pane',
      featured_nodes: ['node-1'],
      site_notice: '<strong>Ready</strong>',
      loading_effect: 'drive',
      default_mobile_show_wordmark: true,
    });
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
    });
    expect((screen.getByLabelText('节点视图') as HTMLSelectElement).value).toBe('table');
    expect(screen.getByRole('switch', { name: '显示全球地图' }).getAttribute('aria-checked')).toBe('false');
  });

  it('destroys loading preview controllers when closed and unmounted', () => {
    const { rerender, unmount } = render(<ThemeDrawer {...drawerProps} />);
    expect(preview.mount).toHaveBeenCalledTimes(1);
    rerender(<ThemeDrawer {...drawerProps} open={false} />);
    expect(preview.destroy).toHaveBeenCalledTimes(1);
    rerender(<ThemeDrawer {...drawerProps} open />);
    unmount();
    expect(preview.destroy).toHaveBeenCalledTimes(2);

  });
  it('preserves an unsaved managed draft while local preferences update', () => {
    const view = render(<ThemeDrawer {...drawerProps} loggedIn />);
    const hero = screen.getByLabelText('顶部自定义标语') as HTMLInputElement;
    fireEvent.input(hero, { target: { value: 'Unsaved Fleet' } });
    view.rerender(<ThemeDrawer {...drawerProps} loggedIn displayPreferences={{ ...DEFAULT_PREFERENCES, view: 'table' }} />);
    expect((screen.getByLabelText('顶部自定义标语') as HTMLInputElement).value).toBe('Unsaved Fleet');
    expect((screen.getByLabelText('节点视图') as HTMLSelectElement).value).toBe('table');
  });

  it('keeps visitor effect previews local and applies the managed effect only after save', async () => {
    const guest = render(<ThemeDrawer {...drawerProps} />);
    fireEvent.click(guest.container.querySelector<HTMLButtonElement>('[data-loading-effect="radar"]') as HTMLButtonElement);
    expect(storage.getItem(CACHED_LOADING_EFFECT_KEY)).toBeNull();
    guest.unmount();

    const saveSettings = vi.fn(async (_changes: RawThemeSettings) => undefined);
    const onLoadingEffectChange = vi.fn();
    const admin = render(<ThemeDrawer {...drawerProps} loggedIn saveSettings={saveSettings} onLoadingEffectChange={onLoadingEffectChange} />);
    fireEvent.click(admin.container.querySelector<HTMLButtonElement>('[data-loading-effect="radar"]') as HTMLButtonElement);
    expect(storage.getItem(CACHED_LOADING_EFFECT_KEY)).toBeNull();
    fireEvent.click(screen.getByText('保存主题配置'));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(1));
    expect(saveSettings.mock.calls[0]?.[0].loading_effect).toBe('radar');
    expect(storage.getItem(CACHED_LOADING_EFFECT_KEY)).toBe('radar');
    expect(onLoadingEffectChange).toHaveBeenCalledWith('radar');
  });

  it('does not carry a guest effect preview into the managed draft after login', async () => {
    const saveSettings = vi.fn(async (_changes: RawThemeSettings) => undefined);
    const view = render(<ThemeDrawer {...drawerProps} saveSettings={saveSettings} />);
    fireEvent.click(view.container.querySelector<HTMLButtonElement>('[data-loading-effect="radar"]') as HTMLButtonElement);
    expect(view.container.querySelector('[data-loading-effect="radar"]')?.getAttribute('aria-pressed')).toBe('true');
    view.rerender(<ThemeDrawer {...drawerProps} loggedIn saveSettings={saveSettings} />);
    fireEvent.click(screen.getByText('保存主题配置'));
    await waitFor(() => expect(saveSettings).toHaveBeenCalledOnce());
    expect(saveSettings.mock.calls[0]?.[0].loading_effect).toBe(SITE_SETTINGS.loading_effect);
  });

  it('persists the map overlap strategy and exposes only the glass tooltip on pin ordering', () => {
    render(<ThemeDrawer {...drawerProps} loggedIn />);
    fireEvent.click(screen.getByRole('button', { name: '微散开' }));
    expect(JSON.parse(storage.getItem(PREFERENCES_KEY) ?? '{}').mapOverlapMode).toBe('spread');
    expect(screen.getByRole('button', { name: '微散开' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('switch', { name: 'Tokyo' }));
    const moveUp = screen.getByRole('button', { name: '上移 Tokyo' });
    expect(moveUp.getAttribute('data-tooltip')).toBe('上移');
    expect(moveUp.hasAttribute('title')).toBe(false);
  });
});
