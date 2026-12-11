import { act, cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  activeModal,
  activePopover,
  displayOverrides,
  lastSyncAt,
  lang,
  search,
  resetStoreForTest,
  loggedIn,
  sortBy,
} from '../src/core/store';
import { HeroWordmark, HERO_REPLAY_EVENT } from '../src/features/header/HeroWordmark';
import { Navbar } from '../src/features/header/Navbar';
import { ProbeStatusPopover } from '../src/features/header/ProbeStatusPopover';
import { prepareSiteNotice, SiteNotice } from '../src/features/header/SiteNotice';
import { ToolbarControls } from '../src/features/header/ToolbarControls';
import { MobilePopoverPortal } from '../src/features/header/popoverPortal';
import { bindTactileControls } from '../src/ui/tactile';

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

function mediaQuery(reduced: boolean, media = '(prefers-reduced-motion: reduce)'): MediaQueryList {
  return {
    matches: reduced,
    media,
    onchange: null,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };
}

function rect(left: number, top: number, width: number, height: number): DOMRect {
  return {
    x: left,
    y: top,
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  };
}

interface TestTouch {
  readonly identifier: number;
  readonly clientX: number;
  readonly clientY: number;
}

function dispatchTouch(
  target: Element,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  touches: readonly TestTouch[],
  changedTouches: readonly TestTouch[] = touches,
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    touches: { value: touches },
    changedTouches: { value: changedTouches },
  });
  act(() => { target.dispatchEvent(event); });
  return event;
}

function touchPress(target: Element, { drag = false, compatibleClick = false } = {}) {
  for (const type of ['pointerdown', ...(drag ? ['pointermove'] : []), 'pointerup', 'click']) {
    const event = new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX: type === 'pointermove' ? 28 : 10,
      clientY: 10, detail: type === 'click' ? 1 : 0,
    });
    Object.defineProperties(event, {
      isTrusted: { value: true },
      pointerId: { value: 1 },
      pointerType: { value: compatibleClick && type === 'click' ? undefined : 'touch' },
    });
    fireEvent(target, event);
  }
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
    const group = input.closest<HTMLElement>('[data-slot="input-group"]')!;
    expect(input.parentElement?.classList.contains('sg-input-scale-slot')).toBe(true);
    expect(input.parentElement?.parentElement).toBe(group);

    // The native submit event is shared by implicit Enter and the Apply button.
    fireEvent.submit(form!);
    expect(group.classList.contains('sg-tactile-error')).toBe(true);
    expect(document.activeElement).toBe(input);

    fireEvent.input(input, { target: { value: '61' } });
    fireEvent.submit(form!);
    expect(document.querySelector('#probe-custom-error')?.textContent).toContain('1–60');
    expect(group.classList.contains('sg-tactile-error')).toBe(true);
    expect(displayOverrides.value.refresh_interval).toBeUndefined();

    for (const value of ['0', '2.5', '100']) {
      fireEvent.input(input, { target: { value } });
      fireEvent.submit(form!);
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(displayOverrides.value.refresh_interval).toBeUndefined();
    }

    fireEvent.input(input, { target: { value: '7' } });
    fireEvent.submit(form!);
    expect(displayOverrides.value.refresh_interval).toBe(7);
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    expect(group.classList.contains('sg-tactile-error')).toBe(false);
    for (const [value, seconds] of [['1', 1], [' 60 ', 60]] as const) {
      fireEvent.input(input, { target: { value } });
      fireEvent.submit(form!);
      expect(displayOverrides.value.refresh_interval).toBe(seconds);
    }
  });

  it('pulses only feedback-enabled controls and waits for the custom submit result', () => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { maxTouchPoints: 1, vibrate });
    const release = bindTactileControls();
    try {
      render(<><ProbeStatusPopover /><ToolbarControls /></>);
      const find = (id: string) => document.getElementById(id)!;
      touchPress(find('probe-status-trigger'));
      touchPress(document.querySelector('[data-probe-interval="5"]')!);
      expect(vibrate).not.toHaveBeenCalled();

      touchPress(find('probe-refresh-now'), { compatibleClick: true });
      expect(vibrate.mock.calls).toEqual([[6]]);
      touchPress(find('probe-refresh-now'), { drag: true });
      fireEvent.click(find('probe-refresh-now'));
      expect(vibrate.mock.calls).toEqual([[6]]);

      const apply = find('probe-custom-apply');
      const input = find('probe-custom-seconds');
      fireEvent.input(input, { target: { value: '61' } });
      touchPress(apply);
      expect(document.activeElement).toBe(input);
      expect(vibrate.mock.calls).toEqual([[6], [[30, 50, 30, 50, 40]]]);
      fireEvent.input(input, { target: { value: '7' } });
      touchPress(apply);
      expect(displayOverrides.value.refresh_interval).toBe(7);

      touchPress(find('btn-view-options'));
      touchPress(document.querySelector('[data-vo-sw="show_tags"]')!);
      touchPress(document.querySelector('[data-vo-sw="show_offline_first"]')!);
      touchPress(find('sort-select-trigger'));
      touchPress(document.querySelector('[data-sort-val="cpu"]')!);
      expect(sortBy.value).toBe('cpu');
      expect(vibrate.mock.calls).toEqual([[6], [[30, 50, 30, 50, 40]], [6], [6]]);
    } finally { release(); }
  });

  it('applies every preset including pause', () => {
    render(<ProbeStatusPopover />);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));
    for (const label of ['1s', '2s', '5s', '10s', '暂停']) {
      fireEvent.click(screen.getByRole('button', { name: label }));
    }
    expect(displayOverrides.value.refresh_interval).toBe(0);
  });

  it('shows refresh motion, applied confirmation, sync time, and clears feedback timers', () => {
    vi.useFakeTimers();
    lastSyncAt.value = new Date('2026-12-07T12:34:56Z').getTime();
    const view = render(<ProbeStatusPopover />);
    fireEvent.click(screen.getByRole('button', { name: /探针状态/ }));

    const sync = document.querySelector('#probe-last-sync');
    expect(sync?.textContent).not.toBe('—');
    expect(sync?.classList.contains('sr-only')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '立即刷新' }));
    expect(document.querySelector('#probe-refresh-icon')?.classList.contains('sg-probe-refresh-spin')).toBe(true);
    expect(document.querySelector('.sr-only')?.textContent).toContain('已请求刷新');

    const input = screen.getByLabelText('自定义秒数（1–60 秒）');
    fireEvent.input(input, { target: { value: '7' } });
    fireEvent.submit(document.querySelector<HTMLFormElement>('#probe-custom-refresh-form')!);
    const apply = screen.getByRole('button', { name: '应用' });
    expect(apply.hasAttribute('data-applied')).toBe(true);
    expect(apply.querySelector('.sg-action-icon-check')).not.toBeNull();
    expect(document.querySelector('.sr-only')?.textContent).toContain('刷新频率已应用');

    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('positions the portaled menu from layout dimensions before opening and retains its exit geometry', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal('matchMedia', vi.fn((query: string) => mediaQuery(query.includes('max-width'), query)));
    const visualViewport = new EventTarget() as VisualViewport;
    Object.defineProperties(visualViewport, {
      width: { value: 390 },
      height: { value: 844 },
      offsetLeft: { value: 0 },
      offsetTop: { value: 0 },
    });
    const viewportAdd = vi.spyOn(visualViewport, 'addEventListener');
    const viewportRemove = vi.spyOn(visualViewport, 'removeEventListener');
    vi.stubGlobal('visualViewport', visualViewport);
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const bodyClick = vi.fn();
    document.body.addEventListener('click', bodyClick);
    const stage = document.createElement('div');
    stage.id = 'sg-stage';
    stage.dataset.mobileApp = 'true';
    document.body.appendChild(stage);

    const view = render(<><ProbeStatusPopover /><ToolbarControls /></>, { container: stage });
    const trigger = screen.getByRole('button', { name: /探针状态/ });
    const root = document.getElementById('probe-status-root')!;
    const anchorRect = vi.spyOn(root, 'getBoundingClientRect');
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
      return this.id === 'probe-status-menu' ? 304 : 0;
    });
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.id === 'probe-status-menu' ? 236 : 0;
    });
    anchorRect.mockReturnValue(rect(24, 40, 120, 36));
    fireEvent.click(trigger);
    const opening = document.querySelector<HTMLElement>('#probe-status-menu')!;
    expect(opening.dataset.open).not.toBe('true');
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });

    const menu = document.querySelector<HTMLElement>('#probe-status-menu');
    expect(menu?.parentElement).toBe(stage);
    expect(menu?.style.left).toBe('24px');
    expect(menu?.style.top).toBe('84px');
    expect(menu?.dataset.open).toBe('true');

    anchorRect.mockReturnValue(rect(72, 120, 120, 36));
    visualViewport.dispatchEvent(new Event('resize'));
    await act(async () => {
      frames.at(-1)?.(performance.now());
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(menu?.style.left).toBe('72px');
    expect(menu?.style.top).toBe('164px');

    anchorRect.mockReturnValue(rect(48, 180, 120, 36));
    visualViewport.dispatchEvent(new Event('scroll'));
    await act(async () => {
      frames.at(-1)?.(performance.now());
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(menu?.style.left).toBe('48px');
    expect(menu?.style.top).toBe('224px');
    bodyClick.mockClear();

    const backdrop = document.querySelector<HTMLElement>('[data-header-popover-backdrop]');
    fireEvent.click(backdrop!);
    expect(bodyClick).not.toHaveBeenCalled();
    expect(activePopover.value).toBeNull();
    expect(menu?.getAttribute('data-open')).toBe('false');
    expect(menu?.hasAttribute('inert')).toBe(true);
    expect(menu?.hasAttribute('hidden')).toBe(false);
    expect(menu?.style.left).toBe('48px');
    expect(menu?.style.top).toBe('224px');
    expect(menu?.dataset.side).toBe('bottom');

    fireEvent.click(trigger);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    act(() => { vi.advanceTimersByTime(180); });
    expect(menu?.getAttribute('data-open')).toBe('true');
    const sortTrigger = document.querySelector<HTMLButtonElement>('#sort-select-trigger')!;
    fireEvent.click(sortTrigger);
    expect(document.querySelector('#sort-select-menu')?.parentElement).toBe(stage);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(menu?.dataset.open).toBe('false');
    expect(menu?.style.top).toBe('224px');
    act(() => { vi.advanceTimersByTime(180); });
    expect(menu?.isConnected).toBe(false);
    expect(document.querySelector('#sort-select-menu')?.getAttribute('data-open')).toBe('true');

    view.unmount();
    expect(viewportRemove.mock.calls.filter(([type]) => type === 'resize')).toHaveLength(
      viewportAdd.mock.calls.filter(([type]) => type === 'resize').length,
    );
    expect(viewportRemove.mock.calls.filter(([type]) => type === 'scroll')).toHaveLength(
      viewportAdd.mock.calls.filter(([type]) => type === 'scroll').length,
    );
    document.body.removeEventListener('click', bodyClick);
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

    fireEvent.click(document.querySelector<HTMLButtonElement>('#sort-select-trigger')!);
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

  it('keeps the display menu limited to node options in their original order', () => {
    const { container } = render(<ToolbarControls />);
    fireEvent.click(screen.getByRole('button', { name: '显示项设置' }));
    const switches = () => [...container.querySelectorAll<HTMLElement>('#view-options-menu [role="switch"]')]
      .map((entry) => entry.dataset.voSw);
    const guest = ['show_offline_first', 'show_total_traffic', 'show_traffic_bar', 'show_tags', 'show_load_temp'];
    expect(switches()).toEqual(guest);
    act(() => { loggedIn.value = true; });
    expect(switches()).toEqual([...guest.slice(0, 2), 'show_pricing', ...guest.slice(2)]);
  });

  it('uses the native text field for search and clearing', () => {
    lang.value = 'en';
    render(<ToolbarControls />);
    const input = screen.getByRole('textbox') as HTMLInputElement;
    fireEvent.input(input, { target: { value: 'Osaka' } });
    expect(search.value).toBe('Osaka');
    const group = input.closest<HTMLElement>('[data-slot="input-group"]')!;
    expect(input.parentElement?.classList.contains('sg-input-scale-slot')).toBe(true);
    expect([...group.children].map((entry) => entry.localName)).toEqual(['svg', 'span']);
    expect([...input.parentElement!.children].map((entry) => entry.localName)).toEqual(['input']);
    expect(group.querySelector('button')).toBeNull();
    fireEvent.input(input, { target: { value: '' } });
    expect(search.value).toBe('');
  });
});

describe('mobile popover backdrop gestures', () => {
  it('ignores foreign touches, closes on the tracked swipe, and consumes the trailing click', () => {
    const onDismiss = vi.fn();
    const underlay = document.createElement('button');
    const underlayClick = vi.fn();
    underlay.addEventListener('click', underlayClick);
    document.body.append(underlay);
    render(<MobilePopoverPortal visible onDismiss={onDismiss}><div>menu</div></MobilePopoverPortal>);
    const backdrop = document.querySelector('[data-header-popover-backdrop="true"]') as HTMLElement;
    const tracked = { identifier: 7, clientX: 10, clientY: 20 };

    dispatchTouch(backdrop, 'touchstart', [tracked]);
    dispatchTouch(backdrop, 'touchmove', [{ identifier: 9, clientX: 80, clientY: 20 }]);
    expect(onDismiss).not.toHaveBeenCalled();

    dispatchTouch(backdrop, 'touchmove', [{ identifier: 7, clientX: 25, clientY: 20 }]);
    expect(onDismiss).toHaveBeenCalledOnce();
    const end = dispatchTouch(backdrop, 'touchend', [], [{ identifier: 7, clientX: 25, clientY: 20 }]);
    expect(end.defaultPrevented).toBe(true);

    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => { underlay.dispatchEvent(click); });
    expect(click.defaultPrevented).toBe(true);
    expect(underlayClick).not.toHaveBeenCalled();
  });
});

describe('sort listbox keyboard navigation', () => {
  it('focuses the selection, wraps arrows, jumps Home/End, and selects with Enter', () => {
    sortBy.value = 'ram';
    render(<ToolbarControls />);
    const trigger = document.querySelector<HTMLButtonElement>('#sort-select-trigger')!;
    fireEvent.click(trigger);

    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('ram');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('net');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('ram');
    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('weight');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('traffic');
    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('traffic');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement?.getAttribute('data-sort-val')).toBe('weight');
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });

    expect(sortBy.value).toBe('cpu');
    expect(activePopover.value).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('prevents Escape but lets Tab and Shift+Tab resume the document focus order', () => {
    render(<ToolbarControls />);
    const trigger = document.querySelector<HTMLButtonElement>('#sort-select-trigger')!;

    fireEvent.click(trigger);
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => { document.activeElement?.dispatchEvent(escape); });
    expect(escape.defaultPrevented).toBe(true);
    expect(activePopover.value).toBeNull();
    expect(document.activeElement).toBe(trigger);

    for (const shiftKey of [false, true]) {
      fireEvent.click(trigger);
      const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
      act(() => { document.activeElement?.dispatchEvent(tab); });
      expect(tab.defaultPrevented).toBe(false);
      expect(activePopover.value).toBeNull();
      expect(document.activeElement).toBe(trigger);
    }
  });

  it.each([false, true])('closes the mobile sort listbox without canceling Tab (Shift: %s)', async (shiftKey) => {
    vi.useFakeTimers();
    vi.stubGlobal('innerWidth', 390);
    sortBy.value = 'ram';
    render(<ToolbarControls />);
    const trigger = document.querySelector<HTMLButtonElement>('#sort-select-trigger')!;
    fireEvent.click(trigger);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const menu = screen.getByRole('listbox');

    // Tab from the trigger intentionally enters the portaled listbox.
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'Tab' });
    expect(document.activeElement).toBe(menu.querySelector('[data-sort-val="ram"]'));
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(menu.querySelector('[data-sort-val="net"]'));

    const tab = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    act(() => { document.activeElement!.dispatchEvent(tab); });
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(menu.inert).toBe(true);
    expect(menu.isConnected).toBe(true);
    act(() => { vi.advanceTimersByTime(180); });
    expect(menu.isConnected).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });
});

describe('navbar authentication state', () => {
  it('switches between the login action and the original admin link', () => {
    const view = render(<Navbar />);
    fireEvent.click(screen.getByRole('button', { name: '登录 Komari' }));
    expect(activeModal.value).toBe('auth');
    expect(screen.queryByRole('link', { name: 'Komari 管理后台' })).toBeNull();

    loggedIn.value = true;
    view.rerender(<Navbar />);
    expect(screen.getByRole('link', { name: 'Komari 管理后台' }).getAttribute('href')).toBe('/admin');
    expect(screen.queryByRole('button', { name: /退出/ })).toBeNull();
    loggedIn.value = false;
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
    const notice = prepareSiteNotice(source);
    expect(notice?.html).not.toMatch(/script|img|javascript:|onclick|onmouseover/i);
    expect(notice?.html).toContain('unsafe');
    expect(notice?.html).toContain('plain');
    const { container } = render(<SiteNotice notice={notice} />);
    expect(container.querySelector('a')).toBeNull();
  });

  it('preserves allowlisted formatting and safe links with hardened rel', () => {
    const { container } = render(<SiteNotice notice={prepareSiteNotice('<strong>Status</strong><br><em>Good</em> <code>200</code> <a href="https://example.com/x">details</a> <a href="mailto:ops@example.com">mail</a>')} />);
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

  it('starts paired glyphs at measured alert positions and keeps unmatched alert glyphs until completion', () => {
    vi.useFakeTimers();
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    }));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.id === 'hero-wordmark') return rect(0, 0, 300, 48);
      if (this.classList.contains('sg-shuffle-cell')) {
        const siblings = this.parentElement
          ? Array.from(this.parentElement.children).filter((element) => element.classList.contains('sg-shuffle-cell'))
          : [];
        const index = siblings.indexOf(this);
        return rect(120 + index * 30, 0, 10, 40);
      }
      if (this.style.visibility === 'hidden') return rect(0, 0, 10, 40);
      return rect(0, 0, 0, 0);
    });
    const { container } = render(<HeroWordmark title="Pane" offlineCount={2} />);
    const wordmark = container.querySelector<HTMLElement>('#hero-wordmark');

    expect(wordmark?.getAttribute('aria-label')).toBe('2个节点离线');
    expect(container.querySelectorAll('feGaussianBlur')).toHaveLength(10);
    expect(container.querySelector('filter:last-child feGaussianBlur')?.getAttribute('stdDeviation')).toBe('0 5.20');
    const targetCells = wordmark?.querySelectorAll<HTMLElement>('.sg-shuffle-cell');
    const exits = wordmark?.querySelectorAll<HTMLElement>('.sg-shuffle-exit-cell');
    expect(parseFloat(targetCells?.[0]?.style.translate ?? '')).toBeCloseTo(7.36);
    expect(Array.from(exits ?? [], (cell) => cell.querySelector('.sg-shuffle-glyph.invisible')?.textContent)).toEqual(['2', '线']);
    expect(wordmark?.querySelector('.sg-shuffle-echo .sg-hero-wordmark-alert')).not.toBeNull();
    act(() => { vi.advanceTimersByTime(2_000); });

    act(() => { frames[0]?.(performance.now() + 5_000); });
    expect(wordmark?.getAttribute('aria-label')).toBe('Pane');
    expect(wordmark?.querySelector('.sg-shuffle-exit-cell')).toBeNull();
    expect(wordmark?.querySelector('.sg-shuffle-echo')).toBeNull();
  });

  it('holds the offline alert under reduced motion then switches statically without RAF', () => {
    vi.useFakeTimers();
    vi.stubGlobal('matchMedia', vi.fn(() => mediaQuery(true)));
    const request = vi.spyOn(window, 'requestAnimationFrame');
    const view = render(<HeroWordmark title="Pane" offlineCount={1} />);
    const wordmark = view.container.querySelector<HTMLElement>('#hero-wordmark');

    expect(wordmark?.getAttribute('aria-label')).toBe('1个节点离线');
    act(() => { vi.advanceTimersByTime(1_999); });
    expect(wordmark?.getAttribute('aria-label')).toBe('1个节点离线');
    act(() => { vi.advanceTimersByTime(1); });
    expect(wordmark?.getAttribute('aria-label')).toBe('Pane');
    expect(request).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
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

  it('keeps the wordmark static until the drawer requests a replay', () => {
    let nextFrame = 1;
    const request = vi.fn(() => nextFrame++);
    vi.stubGlobal('requestAnimationFrame', request);
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    render(<HeroWordmark title="Pane" offlineCount={0} />);
    const wordmark = screen.getByRole('heading', { name: 'Pane' });
    expect(wordmark.hasAttribute('tabindex')).toBe(false);
    expect(wordmark.hasAttribute('data-tooltip')).toBe(false);
    const initial = request.mock.calls.length;
    fireEvent.click(wordmark);
    expect(request.mock.calls).toHaveLength(initial);
    window.dispatchEvent(new Event(HERO_REPLAY_EVENT));
    expect(request.mock.calls.length).toBeGreaterThan(initial);
  });
});
