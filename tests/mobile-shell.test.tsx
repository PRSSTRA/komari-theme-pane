import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GlobalLoader } from '../src/canvas/loading-controller';
import type { DevPreviewBridge } from '../src/core/types';
import { buildPreviewDetailHistory, createPreviewNode, mountLoaderPreview, type PreviewHistorySource } from '../src/dev/loader-preview';
import { MobileDock } from '../src/features/mobile/MobileDock';
import { createDialogLifecycle } from '../src/features/mobile/dialogLifecycle';
import { createMobileShell } from '../src/features/mobile/mobileShell';
import { attachSheetSwipeDismiss } from '../src/features/mobile/useSheetSwipeDismiss';

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    if (!this.isConnected || this.closest('[hidden]')) return [] as unknown as DOMRectList;
    return [new DOMRect(0, 0, 1, 1)] as unknown as DOMRectList;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function touch(identifier: number, clientX: number, clientY: number, target: EventTarget): Touch {
  return { identifier, clientX, clientY, target } as Touch;
}

function dispatchTouch(
  target: EventTarget,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  active: readonly Touch[],
  changed: readonly Touch[] = active,
  cancelable = true,
): TouchEvent {
  const event = new Event(type, { bubbles: true, cancelable }) as TouchEvent;
  Object.defineProperties(event, {
    touches: { value: active as unknown as TouchList },
    changedTouches: { value: changed as unknown as TouchList },
  });
  target.dispatchEvent(event);
  return event;
}

function sheetHarness(
  onDismiss = vi.fn(),
  enabled?: boolean | (() => boolean),
) {
  const modal = document.createElement('div');
  const panel = document.createElement('div');
  const handle = document.createElement('div');
  const content = document.createElement('div');
  handle.className = 'sg-sheet-handle-bar';
  panel.append(handle, content);
  modal.append(panel);
  document.body.append(modal);
  Object.defineProperty(panel, 'offsetHeight', { configurable: true, value: 500 });
  const controller = attachSheetSwipeDismiss({
    panel,
    modal,
    getScrollElement: () => content,
    onDismiss,
    enabled,
  });
  return { modal, panel, handle, content, onDismiss, controller };
}

function safariDockHarness(overrides: Partial<{
  height: number; offsetTop: number; scale: number; svh: number; lvh: number; dvh: number;
  fixed: number; scrollY: number; scrollHeight: number; innerHeight: number;
}> = {}, withVisualViewport = true) {
  vi.useFakeTimers();
  const geometry = {
    height: 695, offsetTop: 0, scale: 1, svh: 695, lvh: 735, dvh: 695,
    fixed: 695, scrollY: 0, scrollHeight: 1_600, innerHeight: 695,
    ...overrides,
  };
  const stage = document.createElement('div');
  const dock = document.createElement('nav');
  dock.append(Object.assign(document.createElement('div'), { className: 'sg-mobile-dock-surface' }));
  stage.append(dock);
  document.body.append(stage);
  const viewport = new EventTarget();
  Object.defineProperties(viewport, {
    height: { get: () => geometry.height },
    offsetTop: { get: () => geometry.offsetTop },
    scale: { get: () => geometry.scale },
  });
  vi.stubGlobal('visualViewport', withVisualViewport ? viewport : null);
  Object.defineProperty(window, 'innerHeight', { configurable: true, get: () => geometry.innerHeight });
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => geometry.scrollY });
  Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, get: () => geometry.scrollHeight });
  const media = Object.assign(new EventTarget(), { matches: true }) as MediaQueryList;
  // Happy DOM drops dynamic viewport units, so supply the measured rects of the three height probes.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (this.style.bottom === '0px') return new DOMRect(0, geometry.fixed, 0, 0);
    const probes = document.body.querySelectorAll(':scope > [aria-hidden="true"]');
    const index = Array.prototype.indexOf.call(probes, this);
    return new DOMRect(0, 0, 0, [geometry.svh, geometry.lvh, geometry.dvh][index] ?? 0);
  });
  let resized: (() => void) | undefined;
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resized = callback; }
    observe() {}
    disconnect() { resized = undefined; }
  });
  const dispatch = (target: EventTarget, type: string) => {
    target.dispatchEvent(new Event(type));
    vi.advanceTimersToNextFrame();
  };
  return {
    dock, geometry, viewport, dispatch,
    mount: () => createMobileShell({ stage, dock, mediaQuery: media, isIOSSafari: true }),
    resizeDynamic: () => { resized?.(); vi.advanceTimersToNextFrame(); },
  };
}

describe('MobileDock', () => {
  it('switches the stage contract for inline, split, and missing-overview modes', () => {
    const stage = document.createElement('div');
    document.body.append(stage);
    const media = new EventTarget() as MediaQueryList;
    Object.defineProperties(media, {
      matches: { value: true },
      media: { value: '(test)' },
    });
    const shell = createMobileShell({
      stage,
      mediaQuery: media,
      tab: 'nodes',
      overviewMode: 'tab',
    });
    const onTabChange = vi.fn((tab: 'nodes' | 'overview') => shell.setTab(tab));
    const view = render(
      <MobileDock tab="nodes" overviewMode="tab" onTabChange={onTabChange} />,
    );
    expect(stage.dataset.mobileOverview).toBe('tab');
    expect(stage.dataset.mobileTab).toBe('nodes');
    const overview = screen.getByRole('button', { name: '概览' });
    expect(overview.parentElement?.classList.contains('sg-mobile-dock-surface')).toBe(true);
    fireEvent.click(overview);
    expect(stage.dataset.mobileTab).toBe('overview');
    expect(onTabChange).toHaveBeenCalledWith('overview');

    shell.setOverviewMode('inline');
    shell.setTab('overview');
    view.rerender(<MobileDock tab="overview" overviewMode="inline" onTabChange={onTabChange} />);
    expect(stage.dataset.mobileOverview).toBe('inline');
    expect(stage.dataset.mobileTab).toBe('nodes');
    expect(screen.getByRole('button', { name: '主页' }).getAttribute('aria-current')).toBe('page');
    expect(view.container.querySelector<HTMLButtonElement>('[data-dock-tab="overview"]')?.hidden).toBe(true);

    shell.setOverviewMode('tab');
    shell.setHasHero(false);
    view.rerender(<MobileDock tab="overview" overviewMode="tab" hasHero={false} onTabChange={onTabChange} />);
    expect(stage.dataset.mobileTab).toBe('nodes');
    expect(view.container.querySelector<HTMLButtonElement>('[data-dock-tab="overview"]')?.hidden).toBe(true);
    shell.dispose();
  });

  it('passes each action button as the managed or auth invoker', () => {
    const onOpenManaged = vi.fn();
    const onOpenAuth = vi.fn();
    render(
      <MobileDock
        tab="nodes"
        overviewMode="tab"
        onTabChange={vi.fn()}
        onOpenManaged={onOpenManaged}
        onOpenAuth={onOpenAuth}
      />,
    );
    const managed = screen.getByRole('button', { name: '配置' });
    const auth = screen.getByRole('button', { name: '登录' });
    fireEvent.click(managed);
    fireEvent.click(auth);
    expect(onOpenManaged).toHaveBeenCalledWith(managed);
    expect(onOpenAuth).toHaveBeenCalledWith(auth);
  });

  it('instantly resets scroll and reveals the dock when switching split tabs, regardless of motion preference', () => {
    const stage = document.createElement('div');
    const dock = document.createElement('nav');
    const surface = document.createElement('div');
    surface.className = 'sg-mobile-dock-surface';
    dock.append(surface);
    document.body.append(stage, dock);
    const mediaQuery = new EventTarget() as MediaQueryList;
    Object.defineProperties(mediaQuery, {
      matches: { value: true },
      media: { value: '(test)' },
    });
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    const reducedMotion = vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    const shell = createMobileShell({ stage, dock, mediaQuery, tab: 'nodes', overviewMode: 'tab' });
    const view = render(<MobileDock tab="nodes" overviewMode="tab" onTabChange={shell.setTab} />);
    shell.setDockHidden(true);
    fireEvent.click(screen.getByRole('button', { name: '概览' }));
    expect(stage.dataset.mobileTab).toBe('overview');
    expect(dock.dataset.dockHidden).toBe('false');
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
    reducedMotion.mockReturnValue({ matches: true } as MediaQueryList);
    view.rerender(<MobileDock tab="overview" overviewMode="tab" onTabChange={shell.setTab} />);
    fireEvent.click(screen.getByRole('button', { name: '节点' }));
    expect(scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'instant' });
    shell.dispose();
  });
});

describe('sheet swipe dismissal', () => {
  it('leaves scrolling and pinch gestures on public remarks to the browser while retaining header dismissal', () => {
    const { panel, controller } = sheetHarness();
    const title = document.createElement('div');
    panel.prepend(title);
    title.className = 'sg-sheet-drag-head';
    const remark = title.appendChild(document.createElement('div'));
    remark.className = 'sg-detail-remark';
    dispatchTouch(remark, 'touchstart', [touch(1, 0, 0, remark)]);
    expect(dispatchTouch(remark, 'touchmove', [touch(1, 0, 80, remark)]).defaultPrevented).toBe(false);
    const pinch = [touch(1, 0, 80, remark), touch(2, 40, 80, remark)];
    dispatchTouch(remark, 'touchstart', pinch);
    expect(dispatchTouch(remark, 'touchmove', pinch).defaultPrevented).toBe(false);
    expect(controller.state()).toBe('idle');
    dispatchTouch(title, 'touchstart', [touch(3, 0, 0, title)]);
    expect(dispatchTouch(title, 'touchmove', [touch(3, 0, 80, title)]).defaultPrevented).toBe(true);
    expect(controller.state()).toBe('drag');
    controller.dispose();
  });

  it.each(['button', 'Escape'])('leaves sheet exit to CSS after dragging back to zero and closing by %s', (trigger) => {
    vi.useFakeTimers();
    const stage = document.createElement('div');
    stage.id = 'sg-stage';
    stage.dataset.mobileApp = 'true';
    const dialog = stage.appendChild(document.createElement('dialog'));
    const panel = dialog.appendChild(document.createElement('div'));
    const handle = panel.appendChild(document.createElement('div'));
    handle.className = 'sg-sheet-handle-bar';
    const button = panel.appendChild(document.createElement('button'));
    document.body.append(stage);
    const lifecycle = createDialogLifecycle({ dialog, panel, onRequestClose: () => lifecycle.dismiss() });
    button.addEventListener('click', () => lifecycle.dismiss());
    lifecycle.present();
    vi.advanceTimersByTime(40);
    dispatchTouch(handle, 'touchstart', [touch(1, 0, 0, handle)]);
    dispatchTouch(handle, 'touchmove', [touch(1, 0, 55, handle)]);
    expect(panel.style.transform).not.toBe('');
    dispatchTouch(handle, 'touchmove', [touch(1, 0, 0, handle)]);
    dispatchTouch(handle, 'touchend', [], [touch(1, 0, 0, handle)]);
    if (trigger === 'button') button.click();
    else dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(panel.style.transform).toBe('');
    expect(panel.style.transition).toBe('');
    expect(panel.inert).toBe(true);
    expect(dialog.open).toBe(true);
    vi.advanceTimersByTime(480);
    expect(dialog.open).toBe(false);
    lifecycle.dispose();
  });

  it('rebounds below the distance threshold and dismisses beyond it', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const rebound = sheetHarness();
    dispatchTouch(rebound.handle, 'touchstart', [touch(1, 0, 0, rebound.handle)]);
    now = 200;
    dispatchTouch(rebound.handle, 'touchmove', [touch(1, 0, 40, rebound.handle)]);
    now = 210;
    dispatchTouch(rebound.handle, 'touchend', [], [touch(1, 0, 40, rebound.handle)]);
    expect(rebound.onDismiss).not.toHaveBeenCalled();
    expect(rebound.panel.style.transform).toBe('');
    expect(rebound.panel.style.transition).toContain('360ms');
    rebound.controller.dispose();

    const dismissed = sheetHarness();
    now = 1_000;
    dispatchTouch(dismissed.handle, 'touchstart', [touch(2, 0, 0, dismissed.handle)]);
    now = 1_200;
    dispatchTouch(dismissed.handle, 'touchmove', [touch(2, 0, 190, dismissed.handle)]);
    now = 1_210;
    dispatchTouch(dismissed.handle, 'touchend', [], [touch(2, 0, 190, dismissed.handle)]);
    expect(dismissed.onDismiss).toHaveBeenCalledOnce();
    dismissed.controller.dispose();
  });

  it('uses the 100ms velocity projection and restores on touch cancellation', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const fast = sheetHarness();
    dispatchTouch(fast.handle, 'touchstart', [touch(3, 0, 0, fast.handle)]);
    now = 30;
    dispatchTouch(fast.handle, 'touchmove', [touch(3, 0, 30, fast.handle)]);
    now = 35;
    dispatchTouch(fast.handle, 'touchend', [], [touch(3, 0, 30, fast.handle)]);
    expect(fast.onDismiss).toHaveBeenCalledOnce();
    fast.controller.dispose();

    const cancelled = sheetHarness();
    now = 100;
    dispatchTouch(cancelled.handle, 'touchstart', [touch(4, 0, 0, cancelled.handle)]);
    now = 120;
    dispatchTouch(cancelled.handle, 'touchmove', [touch(4, 0, 220, cancelled.handle)]);
    dispatchTouch(cancelled.handle, 'touchcancel', [], [touch(4, 0, 220, cancelled.handle)]);
    expect(cancelled.onDismiss).not.toHaveBeenCalled();
    expect(cancelled.modal.hasAttribute('data-dragging')).toBe(false);
    expect(cancelled.panel.style.transform).toBe('');
    cancelled.controller.dispose();
  });

  it('hands a scroll gesture to the sheet at scrollTop zero without losing the touch', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const harness = sheetHarness();
    harness.content.style.overflowY = 'auto';
    Object.defineProperties(harness.content, {
      scrollHeight: { configurable: true, value: 600 },
      clientHeight: { configurable: true, value: 200 },
    });
    harness.content.scrollTop = 100;
    dispatchTouch(harness.content, 'touchstart', [touch(5, 0, 100, harness.content)]);
    now = 20;
    dispatchTouch(harness.content, 'touchmove', [touch(5, 0, 60, harness.content)]);
    harness.content.scrollTop = 0;
    now = 40;
    const handoff = dispatchTouch(harness.content, 'touchmove', [touch(5, 0, 80, harness.content)]);
    expect(handoff.defaultPrevented).toBe(true);
    expect(harness.controller.state()).toBe('drag');
    now = 60;
    dispatchTouch(harness.content, 'touchmove', [touch(5, 0, 140, harness.content)]);
    expect(harness.panel.style.transform).toContain('60px');
    harness.controller.dispose();
  });

  it('cancels a drag when disabled before release and clears every gesture style', () => {
    let enabled = true;
    const harness = sheetHarness(vi.fn(), () => enabled);
    dispatchTouch(harness.handle, 'touchstart', [touch(6, 0, 0, harness.handle)]);
    dispatchTouch(harness.handle, 'touchmove', [touch(6, 0, 220, harness.handle)]);
    enabled = false;
    dispatchTouch(harness.handle, 'touchend', [], [touch(6, 0, 220, harness.handle)]);
    expect(harness.onDismiss).not.toHaveBeenCalled();
    expect(harness.controller.state()).toBe('idle');
    expect(harness.panel.style.transform).toBe('');
    expect(harness.panel.style.transition).toBe('');
    expect(harness.modal.hasAttribute('data-dragging')).toBe(false);
    harness.controller.dispose();
  });

  it('keeps a non-cancelable continuation and releases the inner scroll lock on cancel', () => {
    const harness = sheetHarness();
    harness.content.style.overflowY = 'auto';
    Object.defineProperties(harness.content, {
      scrollHeight: { configurable: true, value: 600 },
      clientHeight: { configurable: true, value: 200 },
    });
    dispatchTouch(harness.content, 'touchstart', [touch(7, 0, 0, harness.content)]);
    const handoff = dispatchTouch(harness.content, 'touchmove', [touch(7, 0, 80, harness.content)], undefined, false);
    expect(handoff.defaultPrevented).toBe(false);
    expect(harness.content.style.overflowY).toBe('hidden');
    dispatchTouch(harness.content, 'touchmove', [touch(7, 0, 120, harness.content)], undefined, false);
    expect(harness.panel.style.transform).toContain('40px');
    dispatchTouch(harness.content, 'touchcancel', [], [touch(7, 0, 120, harness.content)]);
    expect(harness.controller.state()).toBe('idle');
    expect(harness.content.style.overflowY).toBe('auto');
    expect(harness.panel.style.transform).toBe('');
    expect(harness.panel.style.transition).toContain('360ms');
    expect(harness.onDismiss).not.toHaveBeenCalled();
    harness.controller.dispose();
  });
});

describe('mobile shell lifecycle', () => {
  it('tracks viewport changes, restores sheet focus, and detaches all listeners', () => {
    vi.useFakeTimers();
    const stage = document.createElement('div');
    const dock = document.createElement('nav');
    const surface = document.createElement('div');
    const invoker = document.createElement('button');
    const sheet = document.createElement('dialog');
    const field = document.createElement('input');
    surface.className = 'sg-mobile-dock-surface';
    dock.append(surface);
    sheet.append(field);
    document.body.append(stage, dock, invoker, sheet);
    let matches = false;
    const media = new EventTarget() as MediaQueryList;
    Object.defineProperties(media, {
      matches: { get: () => matches },
      media: { value: '(test)' },
    });
    const onModeChange = vi.fn();
    const shell = createMobileShell({ stage, dock, mediaQuery: media, onModeChange });
    expect(stage.dataset.mobileApp).toBe('false');
    matches = true;
    media.dispatchEvent(new Event('change'));
    expect(stage.dataset.mobileApp).toBe('true');

    const lifecycle = createDialogLifecycle({ dialog: sheet, panel: sheet, stage });
    invoker.focus();
    lifecycle.present(invoker);
    field.focus();
    lifecycle.dismiss();
    expect(document.activeElement).toBe(field);
    vi.advanceTimersByTime(420);
    expect(document.activeElement).toBe(invoker);
    lifecycle.dispose();

    shell.setDockHidden(true);
    expect(dock.dataset.dockHidden).toBe('true');
    shell.dispose();
    expect(stage.hasAttribute('data-mobile-app')).toBe(false);
    matches = false;
    media.dispatchEvent(new Event('change'));
    expect(stage.hasAttribute('data-mobile-app')).toBe(false);
  });

  it('keeps a reopened presentation safe from the previous native close event', () => {
    vi.useFakeTimers();
    const dialog = document.createElement('dialog');
    const panel = document.createElement('div');
    const field = document.createElement('input');
    const firstInvoker = document.createElement('button');
    const secondInvoker = document.createElement('button');
    panel.append(field);
    dialog.append(panel);
    document.body.append(firstInvoker, secondInvoker, dialog);
    const onRequestClose = vi.fn();
    vi.spyOn(dialog, 'close').mockImplementation(() => dialog.removeAttribute('open'));
    const lifecycle = createDialogLifecycle({
      dialog,
      panel,
      onRequestClose,
      initialFocus: () => field,
    });
    lifecycle.present(firstInvoker);
    lifecycle.dismiss();
    expect(dialog.dataset.open).toBe('false');
    expect(dialog.open).toBe(true);
    vi.advanceTimersByTime(170);
    expect(dialog.open).toBe(false);
    lifecycle.present(secondInvoker);
    field.focus();
    dialog.dispatchEvent(new Event('close'));
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(field);
    expect(onRequestClose).not.toHaveBeenCalled();
    lifecycle.dispose();
  });

  it('keeps a newly focused control after native close even when the invoker remains usable', () => {
    vi.useFakeTimers();
    const dialog = document.createElement('dialog');
    const panel = document.createElement('div');
    const invoker = document.createElement('button');
    const previous = document.createElement('button');
    const elsewhere = document.createElement('input');
    dialog.append(panel);
    document.body.append(invoker, previous, elsewhere, dialog);
    vi.spyOn(dialog, 'close').mockImplementation(() => { dialog.open = false; previous.focus(); });
    const lifecycle = createDialogLifecycle({ dialog, panel });
    for (const moved of [false, true]) {
      previous.focus();
      lifecycle.present(invoker);
      lifecycle.dismiss();
      vi.advanceTimersByTime(170);
      expect(dialog.open).toBe(false);
      if (moved) elsewhere.focus();
      dialog.dispatchEvent(new Event('close'));
      expect(document.activeElement).toBe(moved ? elsewhere : invoker);
    }
    lifecycle.dispose();
  });

  it('keeps the open form across breakpoint reentry and settles a closed show() before opening native', () => {
    vi.useFakeTimers();
    const stage = document.createElement('div');
    stage.innerHTML = '<main><button>Open</button></main><dialog><div><button>Inside</button></div></dialog>';
    document.body.append(stage);
    const background = stage.querySelector('main')!;
    const invoker = background.querySelector('button')!;
    const dialog = stage.querySelector('dialog')!;
    const panel = dialog.firstElementChild as HTMLElement;
    const field = panel.querySelector('button')!;
    let narrow = false;
    const media = new EventTarget() as MediaQueryList;
    Object.defineProperty(media, 'matches', { get: () => narrow });
    const resize = (mobile: boolean) => { narrow = mobile; media.dispatchEvent(new Event('change')); };
    const shell = createMobileShell({ stage, mediaQuery: media, isIOSSafari: true });
    let modal = false;
    const query = stage.querySelector.bind(stage);
    vi.spyOn(stage, 'querySelector').mockImplementation((selector) =>
      selector === 'dialog:modal' ? (modal ? dialog : null) : query(selector));
    vi.spyOn(dialog, 'showModal').mockImplementation(() => { modal = true; dialog.open = true; });
    vi.spyOn(dialog, 'close').mockImplementation(() => { modal = false; dialog.open = false; });
    const lifecycle = createDialogLifecycle({ stage, dialog, panel, initialFocus: () => field });
    try {
      lifecycle.present(invoker);
      resize(true);
      lifecycle.dismiss();
      lifecycle.present(invoker);
      expect(modal).toBe(true);
      expect(dialog.inert).toBe(false);
      expect(background.inert).toBe(false);
      expect(dialog.hasAttribute('aria-modal')).toBe(false);
      expect(document.activeElement).toBe(field);

      lifecycle.dismiss();
      vi.runAllTimers();
      dialog.dispatchEvent(new Event('close'));
      lifecycle.present(invoker);
      expect(modal).toBe(false);
      expect(background.inert).toBe(true);
      expect(dialog.getAttribute('aria-modal')).toBe('true');
      resize(false);
      lifecycle.dismiss();
      lifecycle.present(invoker);
      expect(modal).toBe(false);
      expect(background.inert).toBe(true);
      expect(document.activeElement).toBe(field);

      lifecycle.dismiss();
      vi.runAllTimers();
      expect(dialog.open).toBe(false);
      lifecycle.present(invoker);
      dialog.dispatchEvent(new Event('close'));
      vi.runAllTimers();
      expect(modal).toBe(true);
      expect(dialog.open).toBe(true);
      expect(dialog.inert).toBe(false);
      expect(background.inert).toBe(false);
      expect(dialog.hasAttribute('aria-modal')).toBe(false);
      expect(dialog.style.getPropertyValue('--sg-ios-sheet-vh')).toBe('');
      expect(document.activeElement).toBe(field);
    } finally {
      lifecycle.dispose();
      shell.dispose();
    }
  });

  it('uses the iOS show path, viewport variables and reversible background inerting', () => {
    vi.useFakeTimers();
    const viewport = new EventTarget() as VisualViewport;
    Object.defineProperties(viewport, {
      height: { configurable: true, value: 500 },
      pageTop: { configurable: true, value: 120 },
      offsetTop: { configurable: true, value: 20 },
    });
    vi.stubGlobal('visualViewport', viewport);
    vi.stubGlobal('innerHeight', 760);
    vi.stubGlobal('screen', { height: 860 });
    const stage = document.createElement('div');
    const main = document.createElement('main');
    const dialog = document.createElement('dialog');
    const panel = document.createElement('div');
    const invoker = document.createElement('button');
    const unrelated = document.createElement('dialog');
    stage.id = 'sg-stage';
    dialog.append(panel);
    stage.append(main, dialog, unrelated);
    document.body.append(invoker, stage);
    const media = new EventTarget() as MediaQueryList;
    Object.defineProperties(media, {
      matches: { value: true },
      media: { value: '(test)' },
    });
    const show = vi.spyOn(dialog, 'show');
    const showModal = vi.spyOn(dialog, 'showModal');
    const shell = createMobileShell({ stage, mediaQuery: media, isIOSSafari: true });
    const lifecycle = createDialogLifecycle({ dialog, panel, stage });
    invoker.focus();
    lifecycle.present(invoker);
    const viewportProbe = document.body.lastElementChild!;
    vi.spyOn(viewportProbe, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 0, 850));
    expect(show).toHaveBeenCalledOnce();
    expect(showModal).not.toHaveBeenCalled();
    expect(main.inert).toBe(true);
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.style.getPropertyValue('--sg-ios-sheet-vh')).toBe('500px');
    expect(dialog.style.getPropertyValue('--sg-ios-sheet-top')).toBe('120px');
    expect(dialog.style.getPropertyValue('--sg-ios-sheet-bleed')).toBe('0px');
    Object.defineProperty(viewport, 'height', { value: 760 });
    viewport.dispatchEvent(new Event('resize'));
    expect(dialog.style.getPropertyValue('--sg-ios-sheet-bleed')).toBe('130px');
    vi.stubGlobal('innerHeight', 850);
    Object.defineProperty(viewport, 'height', { value: 850 });
    viewport.dispatchEvent(new Event('resize'));
    expect(dialog.style.getPropertyValue('--sg-ios-sheet-bleed')).toBe('44px');
    lifecycle.dismiss();
    vi.runAllTimers();
    expect(main.inert).toBe(false);
    expect(dialog.hasAttribute('aria-modal')).toBe(false);
    expect(document.activeElement).toBe(invoker);
    unrelated.setAttribute('open', '');
    lifecycle.dispose();
    shell.dispose();
    expect(unrelated.open).toBe(true);
  });

  it.each(['managed-drawer', 'detail-modal'])('requests one animated dismissal on Escape from a non-modal iOS %s', (id) => {
    const stage = document.createElement('div');
    stage.dataset.mobileApp = stage.dataset.iosSafari = 'true';
    const dialog = document.createElement('dialog');
    dialog.id = id;
    const panel = document.createElement('div');
    dialog.append(panel);
    stage.append(dialog);
    document.body.append(stage);
    const onRequestClose = vi.fn();
    const lifecycle = createDialogLifecycle({ stage, dialog, panel, onRequestClose });
    try {
      lifecycle.present();
      fireEvent.pointerDown(dialog);
      fireEvent.pointerUp(dialog);
      dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
      expect(onRequestClose).not.toHaveBeenCalled();
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, isComposing: true }));
      expect(onRequestClose).not.toHaveBeenCalled();
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(onRequestClose).toHaveBeenCalledOnce();
      expect(dialog.open).toBe(true);
    } finally {
      lifecycle.dispose();
      stage.remove();
    }
  });

  it('gives non-modal Auth Escape priority and restores the underlying sheet and its focus', () => {
    vi.useFakeTimers();
    const stage = document.createElement('div');
    stage.dataset.mobileApp = stage.dataset.iosSafari = 'true';
    stage.innerHTML = `
      <main><button>Open</button></main>
      <dialog id="detail-modal"><div><button>Detail</button></div></dialog>
      <div><dialog id="auth-modal"><div><button>Auth</button></div></dialog></div>
      <dialog id="unrelated-dialog" open aria-modal="true"><button>Unmanaged</button></dialog>`;
    document.body.append(stage);
    const [detail, auth] = [...stage.querySelectorAll('dialog')];
    const unrelated = stage.querySelector<HTMLDialogElement>('#unrelated-dialog')!;
    const authButton = auth!.querySelector('button')!;
    const open = stage.querySelector<HTMLButtonElement>('main button')!;
    const detailButton = detail!.querySelector('button')!;
    const closeDetail = vi.fn();
    const lower = createDialogLifecycle({
      stage, dialog: detail!, panel: detail!.firstElementChild as HTMLElement, onRequestClose: closeDetail,
    });
    const closeAuth = vi.fn(() => upper.dismiss());
    const upper = createDialogLifecycle({
      stage, dialog: auth!, panel: auth!.firstElementChild as HTMLElement, onRequestClose: closeAuth,
    });
    try {
      open.focus();
      lower.present(open);
      detailButton.focus();
      upper.present(detailButton);
      authButton.focus();
      // Re-presenting the lower sheet after Auth does not bring it forward.
      lower.present(open);
      expect(document.activeElement).toBe(authButton);
      expect(auth!.inert).toBe(false);
      expect(unrelated.inert).toBe(false);
      expect(detail!.inert).toBe(true);
      expect(stage.querySelector('main')!.inert).toBe(true);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(closeAuth).toHaveBeenCalledOnce();
      expect(closeDetail).not.toHaveBeenCalled();
      vi.runAllTimers();
      expect(auth!.open).toBe(false);
      expect(detail!.inert).toBe(false);
      expect(document.activeElement).toBe(detailButton);
      fireEvent.keyDown(document.body, { key: 'Escape' });
      expect(closeDetail).toHaveBeenCalledOnce();
    } finally {
      upper.dispose();
      lower.dispose();
    }
  });

  it('falls back from removed detail and drawer invokers to the visible search field', () => {
    vi.useFakeTimers();
    const search = document.createElement('input');
    search.id = 'search-input';
    document.body.append(search);
    for (const id of ['detail-modal', 'managed-drawer']) {
      const invoker = document.createElement('button');
      const dialog = document.createElement('dialog');
      const panel = document.createElement('div');
      dialog.id = id;
      dialog.append(panel);
      document.body.append(invoker, dialog);
      const lifecycle = createDialogLifecycle({ dialog, panel });
      lifecycle.present(invoker);
      invoker.remove();
      lifecycle.dismiss();
      vi.advanceTimersByTime(id === 'managed-drawer' ? 480 : 170);
      expect(document.activeElement).toBe(search);
      lifecycle.dispose();
      dialog.remove();
    }
  });

  it('hides on downward scroll, reveals upward and at the top, then detaches the listener', () => {
    const stage = document.createElement('div');
    const dock = document.createElement('nav');
    const surface = document.createElement('div');
    surface.className = 'sg-mobile-dock-surface';
    dock.append(surface);
    document.body.append(stage, dock);
    const media = new EventTarget() as MediaQueryList;
    Object.defineProperties(media, {
      matches: { value: true },
      media: { value: '(test)' },
    });
    let scrollY = 0;
    let frame: FrameRequestCallback | undefined;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 1_600 });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frame = callback;
      return 1;
    });
    const shell = createMobileShell({ stage, dock, mediaQuery: media });
    scrollY = 100;
    window.dispatchEvent(new Event('scroll'));
    frame?.(0);
    expect(dock.dataset.dockHidden).toBe('true');
    scrollY = 60;
    window.dispatchEvent(new Event('scroll'));
    frame?.(0);
    expect(dock.dataset.dockHidden).toBe('false');
    shell.setDockHidden(true);
    scrollY = 0;
    window.dispatchEvent(new Event('scroll'));
    frame?.(0);
    expect(dock.dataset.dockHidden).toBe('false');
    shell.dispose();
    frame = undefined;
    scrollY = 100;
    window.dispatchEvent(new Event('scroll'));
    expect(frame).toBeUndefined();
  });

  it('keeps a 10px short page dock visible on non-iOS', () => {
    const media = new EventTarget() as MediaQueryList;
    Object.defineProperties(media, {
      matches: { value: true },
      media: { value: '(test)' },
    });
    let scrollY = 0;
    let frame: FrameRequestCallback | undefined;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 610 });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frame = callback;
      return 1;
    });
    const stage = document.createElement('div');
    const dock = document.createElement('nav');
    document.body.append(stage, dock);
    const shell = createMobileShell({ stage, dock, mediaQuery: media });
    scrollY = 10;
    window.dispatchEvent(new Event('scroll'));
    frame?.(0);
    expect(dock.dataset.dockHidden).toBe('false');
    shell.dispose();
  });

  it('hides at a 52px page bottom before a second wheel pull reveals the dock', () => {
    const stage = document.createElement('div');
    const dock = document.createElement('nav');
    document.body.append(stage, dock);
    const media = new EventTarget() as MediaQueryList;
    Object.defineProperties(media, {
      matches: { value: true },
      media: { value: '(test)' },
    });
    let scrollY = 0;
    let frame: FrameRequestCallback | undefined;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 652 });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frame = callback;
      return 1;
    });
    const shell = createMobileShell({ stage, dock, mediaQuery: media });
    scrollY = 52;
    window.dispatchEvent(new Event('scroll'));
    frame?.(0);
    expect(dock.dataset.dockHidden).toBe('true');
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: 24 }));
    expect(dock.dataset.dockHidden).toBe('false');
    shell.dispose();
  });

  it('reveals a hidden dock from wheel and upward touch intent at an unchanged page bottom', () => {
    const stage = document.createElement('div');
    const dock = document.createElement('nav');
    const surface = document.createElement('div');
    surface.className = 'sg-mobile-dock-surface';
    dock.append(surface);
    document.body.append(stage, dock);
    const media = new EventTarget() as MediaQueryList;
    Object.defineProperties(media, {
      matches: { value: true },
      media: { value: '(test)' },
    });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 600 });
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 1_000 });
    Object.defineProperty(document.documentElement, 'scrollHeight', { configurable: true, value: 1_600 });
    const shell = createMobileShell({ stage, dock, mediaQuery: media });
    shell.setDockHidden(true);
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: 24 }));
    expect(dock.dataset.dockHidden).toBe('false');
    shell.setDockHidden(true);
    dispatchTouch(window, 'touchstart', [touch(8, 20, 500, window)]);
    dispatchTouch(window, 'touchmove', [touch(8, 22, 460, window)]);
    expect(dock.dataset.dockHidden).toBe('false');
    shell.dispose();
  });

  it('tracks each visual toolbar frame without replacing the animated surface transform', () => {
    const { dock, geometry, viewport, dispatch, mount } = safariDockHarness({
      fixed: 735, offsetTop: 13, innerHeight: 735, dvh: 735, scrollY: 300,
    });
    dock.style.marginBottom = '2px';
    const shell = mount();
    expect(dock.dataset.dockHidden).toBe('false'); // The layout and dvh still say "collapsed".
    expect(dock.style.marginBottom).toBe('27px');
    geometry.height = 700;
    dispatch(viewport, 'resize');
    expect(dock.style.marginBottom).toBe('22px');
    expect(dock.dataset.dockHidden).toBe('false');
    geometry.height = 705; // No single resize changes by more than 5px.
    dispatch(viewport, 'resize');
    expect(dock.dataset.dockHidden).toBe('true');
    geometry.offsetTop = 18;
    dispatch(viewport, 'scroll');
    expect(dock.style.marginBottom).toBe('12px');
    expect(dock.style.transform).toBe('');
    expect(dock.firstElementChild?.getAttribute('style')).toBeNull();

    Object.assign(geometry, { height: 365, offsetTop: 75, scale: 2 });
    dispatch(viewport, 'resize');
    expect(dock.dataset.dockHidden).toBe('true');
    expect(dock.style.marginBottom).toBe('2px');
    Object.assign(geometry, { height: 698, offsetTop: 12, scale: 1 });
    dispatch(viewport, 'resize');
    expect(dock.dataset.dockHidden).toBe('false');
    expect(dock.dataset.dockRevealed).toBe('true');
    expect(dock.style.marginBottom).toBe('25px');
    shell.dispose();
    expect(dock.style.marginBottom).toBe('2px');
    expect(document.querySelector('div[aria-hidden="true"]')).toBeNull();
    dispatch(viewport, 'resize');
    dispatch(viewport, 'scroll');
    expect(dock.style.marginBottom).toBe('2px');
  });

  it.each(['dynamic', 'visual'] as const)('follows the %s height when it leads a toolbar transition', (first) => {
    const { dock, geometry, viewport, dispatch, mount, resizeDynamic } = safariDockHarness({ fixed: 735 });
    const shell = mount();
    const update = {
      dynamic(height: number) {
        geometry.dvh = height;
        resizeDynamic();
      },
      visual(height: number) {
        geometry.height = height;
        dispatch(viewport, 'resize');
      },
    };
    const second = first === 'dynamic' ? 'visual' : 'dynamic';
    expect(dock.dataset.dockHidden).toBe('false');
    update[first](700);
    expect(dock.dataset.dockHidden).toBe('false');
    update[first](705);
    expect(dock.dataset.dockHidden).toBe('true');
    geometry.offsetTop = 5;
    dispatch(viewport, 'scroll');
    expect(dock.style.marginBottom).toBe(first === 'dynamic' ? '35px' : '25px');
    expect(dock.dataset.dockHidden).toBe('true');
    update[second](705);
    expect(dock.dataset.dockHidden).toBe('true');

    update[second](700); // The other source leads the reverse transition.
    expect(dock.dataset.dockHidden).toBe('false');
    resizeDynamic(); // No new height: an observer callback must not reapply the stale sample.
    expect(dock.dataset.dockHidden).toBe('false');
    update[first](700);
    expect(dock.dataset.dockHidden).toBe('false');
    shell.dispose();
  });

  it('prefers the visual height if both toolbar heights change in one frame', () => {
    const { dock, geometry, resizeDynamic, mount } = safariDockHarness();
    const shell = mount();
    Object.assign(geometry, { height: 700, dvh: 735 });
    resizeDynamic();
    expect(dock.dataset.dockHidden).toBe('false');
    Object.assign(geometry, { height: 705, dvh: 695 });
    resizeDynamic();
    expect(dock.dataset.dockHidden).toBe('true');
    shell.dispose();
  });

  it('starts collapsed without a flash and re-syncs when restored from bfcache', () => {
    const { dock, geometry, mount } = safariDockHarness({ height: 735, fixed: 735, scrollY: 100 });
    const shell = mount();
    expect(dock.dataset.dockHidden).toBe('true');
    expect(dock.dataset.dockSettledHidden).toBe('true');
    expect(dock.style.marginBottom).toBe('');
    Object.assign(geometry, { height: 695, fixed: 695 });
    const persisted = () => Object.assign(new Event('pageshow'), { persisted: true });
    window.dispatchEvent(persisted());
    expect(dock.dataset.dockHidden).toBe('false');
    expect(dock.dataset.dockSettledHidden).toBeUndefined();
    expect(dock.style.marginBottom).toBe('');
    shell.dispose();
    geometry.height = 735;
    window.dispatchEvent(persisted());
    expect(dock.dataset.dockHidden).toBeUndefined();
  });

  it('uses dynamic viewport and window resize when the visual viewport is unavailable', () => {
    const { dock, geometry, dispatch, mount, resizeDynamic } = safariDockHarness({}, false);
    const shell = mount();
    geometry.dvh = 705;
    resizeDynamic();
    expect(dock.dataset.dockHidden).toBe('true');
    geometry.dvh = 700;
    dispatch(window, 'resize');
    expect(dock.dataset.dockHidden).toBe('false');
    shell.dispose();
    geometry.dvh = 735;
    resizeDynamic();
    expect(dock.dataset.dockHidden).toBeUndefined();
  });

  it('keeps the first arrival hidden, reveals on a second upward swipe, and never hides a 40px page', () => {
    const { dock, geometry, viewport, dispatch, mount } = safariDockHarness({ scrollHeight: 747 });
    const shell = mount();
    dispatchTouch(window, 'touchstart', [touch(1, 20, 500, window)]);
    geometry.scrollY = 52;
    dispatch(window, 'scroll');
    expect(dock.dataset.dockHidden).toBe('true');
    dispatchTouch(window, 'touchmove', [touch(1, 20, 455, window)]);
    expect(dock.dataset.dockHidden).toBe('true');
    dispatchTouch(window, 'touchend', []);
    dispatchTouch(window, 'touchstart', [touch(2, 20, 500, window)]);
    dispatchTouch(window, 'touchmove', [touch(2, 21, 460, window)]);
    expect(dock.dataset.dockHidden).toBe('false');
    geometry.height = 735;
    dispatch(viewport, 'resize');
    expect(dock.dataset.dockHidden).toBe('false');
    geometry.scrollHeight = 900;
    dispatch(window, 'scroll');
    expect(dock.dataset.dockHidden).toBe('true');
    geometry.scrollHeight = 735;
    dispatch(viewport, 'resize');
    expect(dock.dataset.dockHidden).toBe('false');
    shell.dispose();
  });

  it('uses scroll direction when Safari has no collapsible span despite a screen-height gap', () => {
    vi.stubGlobal('screen', { height: 759 });
    const { dock, geometry, dispatch, mount } = safariDockHarness({ lvh: 695, scrollY: 90 });
    const shell = mount();
    expect(dock.dataset.dockHidden).toBe('false');
    geometry.scrollY = 120;
    dispatch(window, 'scroll');
    expect(dock.dataset.dockHidden).toBe('true');
    geometry.scrollY = 95;
    dispatch(window, 'scroll');
    expect(dock.dataset.dockHidden).toBe('false');
    shell.dispose();
  });
});

type PreviewState = {
  theme: 'dark' | 'light';
  lang: 'zh-CN' | 'en';
  loggedIn: boolean;
  reduceTransparency: boolean;
};

function previewBridge(): { bridge: DevPreviewBridge; state: PreviewState } {
  const state: PreviewState = {
    theme: 'dark',
    lang: 'zh-CN',
    loggedIn: false,
    reduceTransparency: false,
  };
  const bridge: DevPreviewBridge = {
    getState: vi.fn(() => state),
    setAppearance: vi.fn((theme) => { if (theme !== 'system') state.theme = theme; }),
    toggleGlass: vi.fn(() => { state.reduceTransparency = !state.reduceTransparency; }),
    toggleLang: vi.fn(() => { state.lang = state.lang === 'zh-CN' ? 'en' : 'zh-CN'; }),
    toggleLoggedIn: vi.fn(() => { state.loggedIn = !state.loggedIn; }),
    finishHomepageReveal: vi.fn(),
    setEmbeddedActive: vi.fn(),
    openDetailLoadingPreview: vi.fn(),
    openDetailTransitionPreview: vi.fn(),
    getStageLabel: vi.fn((stage) => stage),
    injectVirtualNodes: vi.fn(),
    setHistoryOverride: vi.fn(),
  };
  return { bridge, state };
}

function previewLoader(): GlobalLoader {
  let visible = false;
  return {
    show: vi.fn(() => { visible = true; }),
    hide: vi.fn(async () => { visible = false; }),
    setLabel: vi.fn(),
    isVisible: vi.fn(() => visible),
    destroy: vi.fn(),
  };
}

describe('isolated loader preview', () => {
  it('mounts through all-bridge controls, switches state, and leaves no DOM or timers', async () => {
    const stage = document.createElement('div');
    stage.id = 'sg-stage';
    document.body.append(stage);
    const { bridge } = previewBridge();
    const loader = previewLoader();
    const releaseBridge = vi.fn();
    const preview = mountLoaderPreview({
      bridge,
      globalLoader: loader,
      stage,
      search: '?loader=preview',
      releaseBridge,
    });
    expect(preview).not.toBeNull();
    expect(bridge.injectVirtualNodes).toHaveBeenCalledWith([
      expect.objectContaining({ uuid: 'preview-node-1' }),
    ]);
    expect(bridge.setHistoryOverride).toHaveBeenCalledWith(expect.any(Function));
    expect(stage.querySelector('[data-preview-effect]')).toBeNull();
    fireEvent.click(stage.querySelector<HTMLButtonElement>('[data-preview-theme="light"]')!);
    await Promise.resolve();
    expect(bridge.setAppearance).toHaveBeenCalledWith('light');
    fireEvent.click(stage.querySelector<HTMLButtonElement>('[data-preview-detail-transition]')!);
    expect(bridge.openDetailTransitionPreview).toHaveBeenCalledOnce();

    preview?.destroy();
    expect(stage.querySelector('#sg-loader-preview-dock')).toBeNull();
    expect(bridge.setHistoryOverride).toHaveBeenLastCalledWith(null);
    expect(bridge.setEmbeddedActive).toHaveBeenLastCalledWith(false);
    expect(releaseBridge).toHaveBeenCalledOnce();
    expect(document.querySelector('#sg-loader-preview-dock')).toBeNull();
  });
  it('settles virtual Load before Ping and aborts a closed detail and an unmounted preview', async () => {
    vi.useFakeTimers();
    const stage = document.body.appendChild(document.createElement('div'));
    const { bridge } = previewBridge();
    const preview = mountLoaderPreview({ bridge, globalLoader: previewLoader(), stage, search: '?loader=preview' })!;
    fireEvent.click(stage.querySelector('[data-preview-detail-transition]')!);
    const request = vi.mocked(bridge.setHistoryOverride).mock.lastCall?.[0] as PreviewHistorySource;
    const resolved: string[] = [];
    const load = request('preview-node-1', 'load', 6).then(() => resolved.push('load'));
    const ping = request('preview-node-1', 'ping', 6).then(() => resolved.push('ping'));
    await vi.advanceTimersByTimeAsync(649);
    expect(resolved).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(resolved).toEqual(['load']);
    await vi.advanceTimersByTimeAsync(449);
    expect(resolved).toEqual(['load']);
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all([load, ping]);
    expect(resolved).toEqual(['load', 'ping']);
    const dialog = new AbortController();
    const closed = request('preview-node-1', 'load', 6, dialog.signal).catch((error: DOMException) => error.name);
    dialog.abort();
    expect(await closed).toBe('AbortError');
    const destroyed = request('preview-node-1', 'ping', 6).catch((error: DOMException) => error.name);
    preview.destroy();
    expect(await destroyed).toBe('AbortError');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses normalized MiB/s preview speeds and complete load and ping history shapes', () => {
    const previewNode = createPreviewNode();
    expect(previewNode.netIn).toBe(2.4);
    expect(previewNode.netOut).toBe(1.1);
    const history = buildPreviewDetailHistory(6) as {
      load: { sample: (count: number) => { up: number[]; down: number[] } };
      ping: {
        series: Array<{ recordTimesOnly: boolean }>;
        sample: (count: number) => { series: Array<{ recordTimesOnly: boolean }> };
      };
    };
    const load = history.load.sample(8);
    expect(load.up).toHaveLength(8);
    expect(load.down).toHaveLength(8);
    expect(history.ping.series.every((series) => series.recordTimesOnly === false)).toBe(true);
    expect(history.ping.sample(8).series.every((series) => series.recordTimesOnly === false)).toBe(true);
  });
});
