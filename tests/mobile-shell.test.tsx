import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GlobalLoader } from '../src/canvas/loading-controller';
import type { DevPreviewBridge, LoadingEffect } from '../src/core/types';
import { mountLoaderPreview } from '../src/dev/loader-preview';
import { MobileDock } from '../src/features/mobile/MobileDock';
import { createMobileShell } from '../src/features/mobile/mobileShell';
import { attachSheetSwipeDismiss } from '../src/features/mobile/useSheetSwipeDismiss';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.replaceChildren();
});

function touch(identifier: number, clientX: number, clientY: number, target: EventTarget): Touch {
  return { identifier, clientX, clientY, target } as Touch;
}

function dispatchTouch(
  target: Element,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  active: readonly Touch[],
  changed: readonly Touch[] = active,
): TouchEvent {
  const event = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperties(event, {
    touches: { value: active as unknown as TouchList },
    changedTouches: { value: changed as unknown as TouchList },
  });
  target.dispatchEvent(event);
  return event;
}

function sheetHarness(onDismiss = vi.fn()) {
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
  });
  return { modal, panel, handle, content, onDismiss, controller };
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
    expect(screen.getByRole('button', { name: '节点' }).getAttribute('aria-current')).toBe('page');
    expect(view.container.querySelector<HTMLButtonElement>('[data-dock-tab="overview"]')?.hidden).toBe(true);

    shell.setOverviewMode('tab');
    shell.setHasHero(false);
    view.rerender(<MobileDock tab="overview" overviewMode="tab" hasHero={false} onTabChange={onTabChange} />);
    expect(stage.dataset.mobileTab).toBe('nodes');
    expect(view.container.querySelector<HTMLButtonElement>('[data-dock-tab="overview"]')?.hidden).toBe(true);
    shell.dispose();
  });
});

describe('sheet swipe dismissal', () => {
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
});

describe('mobile shell lifecycle', () => {
  it('tracks viewport changes, restores sheet focus, and detaches all listeners', () => {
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

    invoker.focus();
    shell.openSheet(sheet, invoker);
    field.focus();
    shell.closeSheet(sheet);
    expect(document.activeElement).toBe(invoker);

    shell.setDockHidden(true);
    expect(dock.dataset.dockHidden).toBe('true');
    shell.dispose();
    expect(stage.hasAttribute('data-mobile-app')).toBe(false);
    matches = false;
    media.dispatchEvent(new Event('change'));
    expect(stage.hasAttribute('data-mobile-app')).toBe(false);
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
    setEffect: vi.fn(),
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
  let effect: LoadingEffect = 'drive';
  let visible = false;
  return {
    show: vi.fn((options) => { visible = true; if (options?.effect) effect = options.effect; }),
    hide: vi.fn(async () => { visible = false; }),
    setLabel: vi.fn(),
    setEffect: vi.fn((next) => { effect = next; }),
    getEffect: vi.fn(() => effect),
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
    fireEvent.click(stage.querySelector<HTMLButtonElement>('[data-preview-effect="radar"]')!);
    expect(bridge.setEffect).toHaveBeenCalledWith('radar');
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
});
