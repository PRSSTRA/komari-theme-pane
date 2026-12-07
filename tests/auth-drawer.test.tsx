import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_PREFERENCES, PREFERENCES_KEY } from '../src/core/preferences';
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

beforeEach(() => {
  storage = new MemoryStorage();
  vi.stubGlobal('localStorage', storage);
  preview.destroy.mockClear();
  preview.redrawAll.mockClear();
  preview.mount.mockClear();
  drawerProps.onOpenChange.mockClear();
});

afterEach(() => {
  cleanup();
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

    const factorRequest = resolveLoginSubmission(
      beginLoginSubmission(validLoginState()).state,
      validLoginState().revision,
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
  it('preserves the two-layer dialog contract', () => {
    const { container } = render(<AuthModal open lang="en" onOpenChange={vi.fn()} />);
    const outer = container.querySelector<HTMLDialogElement>('#auth-modal');
    const inner = outer?.querySelector<HTMLFormElement>('#auth-dialog');
    expect(outer?.getAttribute('closedby')).toBe('any');
    expect(outer?.dataset.open).toBe('true');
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
});

describe('ThemeDrawer', () => {
  it('preserves the two-layer drawer contract and hides managed controls while logged out', () => {
    const { container } = render(<ThemeDrawer {...drawerProps} />);
    const outer = container.querySelector<HTMLDialogElement>('#managed-drawer');
    const panel = outer?.querySelector<HTMLElement>('#managed-drawer-panel');
    expect(outer?.dataset.open).toBe('true');
    expect(outer?.classList.contains('sg-native-dialog')).toBe(true);
    expect(panel?.tagName).toBe('ASIDE');
    expect(panel?.dataset.slot).toBe('drawer-content');
    expect(panel?.classList.contains('bg-popover')).toBe(true);
    expect(screen.queryByText('站点内容')).toBeNull();
    expect(screen.queryByText('置顶服务器')).toBeNull();
    expect(screen.queryByText('保存主题配置')).toBeNull();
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
});
