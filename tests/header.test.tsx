import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeModal,
  activePopover,
  displayOverrides,
  loggedIn,
  resetStoreForTest,
  setLoggedIn,
} from '../src/core/store';
import { HeroWordmark, HERO_REPLAY_EVENT } from '../src/features/header/HeroWordmark';
import { Navbar } from '../src/features/header/Navbar';
import { ProbeStatusPopover } from '../src/features/header/ProbeStatusPopover';
import { sanitizeNoticeHtml, SiteNotice } from '../src/features/header/SiteNotice';
import { ToolbarControls } from '../src/features/header/ToolbarControls';

class ResizeObserverStub implements ResizeObserver {
  static disconnect = vi.fn();
  readonly root = null;
  readonly rootMargin = '';
  readonly thresholds = [];
  observe(): void {}
  unobserve(): void {}
  disconnect(): void { ResizeObserverStub.disconnect(); }
  takeRecords(): ResizeObserverEntry[] { return []; }
}

function mediaQuery(reduced: boolean): MediaQueryList {
  return {
    matches: reduced,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };
}

beforeEach(() => {
  resetStoreForTest();
  ResizeObserverStub.disconnect.mockClear();
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.stubGlobal('matchMedia', vi.fn(() => mediaQuery(false)));
});

afterEach(() => {
  cleanup();
  resetStoreForTest();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('probe refresh controls', () => {
  it('accepts integer custom intervals from 1 to 60 and rejects invalid values', () => {
    render(<ProbeStatusPopover />);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));
    const input = screen.getByLabelText('自定义秒数（1–60 秒）');
    const form = document.querySelector<HTMLFormElement>('#probe-custom-refresh-form');
    expect(form).not.toBeNull();

    fireEvent.input(input, { target: { value: '61' } });
    fireEvent.submit(form!);
    expect(document.querySelector('#probe-custom-error')?.textContent).toContain('1–60');
    expect(displayOverrides.value.refresh_interval).toBeUndefined();

    fireEvent.input(input, { target: { value: '2.5' } });
    fireEvent.submit(form!);
    expect(input.getAttribute('aria-invalid')).toBe('true');

    fireEvent.input(input, { target: { value: '7' } });
    fireEvent.submit(form!);
    expect(displayOverrides.value.refresh_interval).toBe(7);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
  });

  it('applies every preset including pause', () => {
    render(<ProbeStatusPopover />);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));
    for (const label of ['1s', '2s', '5s', '10s', '暂停']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
    }
    expect(displayOverrides.value.refresh_interval).toBe(0);
  });
});

describe('mutually exclusive header popovers', () => {
  it('opens probe, view-options, and sort one at a time and toggles them closed', () => {
    render(<><ProbeStatusPopover /><ToolbarControls /></>);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));
    expect(activePopover.value).toBe('probe');
    expect(document.querySelector('#probe-status-menu')?.getAttribute('data-open')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '显示项设置' }));
    expect(activePopover.value).toBe('view-options');
    expect(document.querySelector('#probe-status-menu')?.getAttribute('data-open')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: /默认/ }));
    expect(activePopover.value).toBe('sort');
    expect(document.querySelector('#view-options-menu')?.getAttribute('data-open')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: /默认/ }));
    expect(activePopover.value).toBeNull();
  });

  it('closes an open popover on Escape and outside pointerdown', () => {
    render(<><ProbeStatusPopover /><ToolbarControls /><button type="button">outside</button></>);
    fireEvent.click(screen.getByRole('button', { name: '显示项设置' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(activePopover.value).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /默认/ }));
    fireEvent.pointerDown(screen.getByRole('button', { name: 'outside' }));
    expect(activePopover.value).toBeNull();
  });
});

describe('navbar authentication state', () => {
  it('switches between the login action and admin plus logout actions', () => {
    const view = render(<Navbar />);
    fireEvent.click(screen.getByRole('button', { name: '登录 Komari' }));
    expect(activeModal.value).toBe('auth');
    expect(screen.queryByRole('link', { name: 'Komari 管理后台' })).toBeNull();

    setLoggedIn(true);
    view.rerender(<Navbar />);
    expect(screen.getByRole('link', { name: 'Komari 管理后台' }).getAttribute('href')).toBe('/admin');
    fireEvent.click(screen.getByRole('button', { name: '退出登录' }));
    expect(loggedIn.value).toBe(false);
    view.rerender(<Navbar />);
    expect(screen.getByRole('button', { name: '登录 Komari' })).toBeTruthy();
  });

  it('disconnects its ResizeObserver on unmount', () => {
    const view = render(<Navbar />);
    view.unmount();
    expect(ResizeObserverStub.disconnect).toHaveBeenCalledOnce();
  });
});

describe('site notice sanitization', () => {
  it('drops scripts, event handlers, javascript links, and illegal elements', () => {
    const source = '<script>alert(1)</script><img src=x onerror=alert(2)><a href="javascript:alert(3)" onclick="alert(4)">unsafe</a><span onmouseover="alert(5)">plain</span>';
    const html = sanitizeNoticeHtml(source);
    expect(html).not.toMatch(/script|img|javascript:|onclick|onmouseover/i);
    expect(html).toContain('unsafe');
    expect(html).toContain('plain');
    const { container } = render(<SiteNotice notice={source} />);
    expect(container.querySelector('a')).toBeNull();
  });

  it('preserves allowlisted formatting and safe links with hardened rel', () => {
    const { container } = render(<SiteNotice notice={'<strong>Status</strong><br><em>Good</em> <code>200</code> <a href="https://example.com/x">details</a> <a href="mailto:ops@example.com">mail</a>'} />);
    expect(container.querySelector('strong')?.textContent).toBe('Status');
    expect(container.querySelector('br')).not.toBeNull();
    expect(container.querySelector('em')?.textContent).toBe('Good');
    expect(container.querySelector('code')?.textContent).toBe('200');
    const links = Array.from(container.querySelectorAll('a'));
    expect(links).toHaveLength(2);
    expect(links.every((link) => link.rel === 'noopener noreferrer')).toBe(true);
    expect(links[0]?.href).toBe('https://example.com/x');
  });
});

describe('hero wordmark animation lifecycle', () => {
  it('renders a static wordmark under reduced motion without scheduling animation', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => mediaQuery(true)));
    const request = vi.spyOn(window, 'requestAnimationFrame');
    const { container } = render(<HeroWordmark title="Komari Pane" offlineCount={0} />);
    expect(container.querySelector('#hero-wordmark')?.getAttribute('aria-label')).toBe('Komari Pane');
    expect(container.querySelectorAll('feGaussianBlur')).toHaveLength(0);
    expect(request).not.toHaveBeenCalled();
  });

  it('cancels RAF and delayed morph timers on unmount', () => {
    vi.useFakeTimers();
    let nextFrame = 1;
    const request = vi.fn(() => nextFrame++);
    const cancel = vi.fn();
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', cancel);

    const active = render(<HeroWordmark title="Pane" offlineCount={0} />);
    expect(request).toHaveBeenCalled();
    active.unmount();
    expect(cancel).toHaveBeenCalled();

    const delayed = render(<HeroWordmark title="Pane" offlineCount={2} />);
    expect(vi.getTimerCount()).toBe(1);
    delayed.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('replays from click and the global replay event while retaining a single animation handle', () => {
    let nextFrame = 1;
    const request = vi.fn(() => nextFrame++);
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    render(<HeroWordmark title="Pane" offlineCount={0} />);
    const wordmark = screen.getByRole('button', { name: 'Pane' });
    const initial = request.mock.calls.length;
    fireEvent.click(wordmark);
    window.dispatchEvent(new Event(HERO_REPLAY_EVENT));
    expect(request.mock.calls.length).toBeGreaterThan(initial);
  });
});
