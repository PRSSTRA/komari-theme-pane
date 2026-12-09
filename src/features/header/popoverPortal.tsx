import type { ComponentChildren, RefObject } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { activePopover, dismissPopover } from '../../core/store';
import type { ActivePopover } from '../../core/types';
import { positionMenu } from '../../ui/floating';

const MOBILE_QUERY = '(pointer: coarse) and (max-width: 767px)';
const EXIT_MS = 180;
const SWIPE_THRESHOLD = 8;
const CLICK_SUPPRESSION_MS = 700;

interface BackdropTouch {
  readonly identifier: number;
  readonly startX: number;
  readonly startY: number;
  swiped: boolean;
}

export type HeaderPopoverPlacement = 'bottom-start' | 'bottom-end';

interface AnchoredPopoverOptions {
  open: boolean;
  mobile: boolean;
  fitZoomedViewport?: boolean;
  anchorRef: RefObject<HTMLElement>;
  anchorSelector?: string;
  menuRef: RefObject<HTMLElement>;
  placement: HeaderPopoverPlacement;
  onDismiss: (trigger?: HTMLElement) => void;
}

interface MobilePopoverPortalProps {
  children: ComponentChildren;
  visible: boolean;
  onDismiss: () => void;
}

function mobilePopoverActive(): boolean {
  const stageMode = document.getElementById('sg-stage')?.dataset.mobileApp;
  if (stageMode !== undefined) return stageMode === 'true';
  return (window.matchMedia?.(MOBILE_QUERY).matches ?? false) || window.innerWidth <= 767;
}

export function bindPopoverDismiss(
  kind: Exclude<ActivePopover, null>,
  trigger: HTMLElement | null,
  inside: (target: Node) => boolean,
): () => void {
  const outside = (event: Event) => {
    if (event.target instanceof Node && !inside(event.target)) dismissPopover(kind, null, event.type === 'pointerdown');
  };
  const escape = (event: KeyboardEvent) => {
    if (activePopover.peek() !== kind || event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    event.preventDefault();
    dismissPopover(kind, trigger);
  };
  for (const type of ['pointerdown', 'click']) document.addEventListener(type, outside);
  document.addEventListener('keydown', escape);
  return () => {
    for (const type of ['pointerdown', 'click']) document.removeEventListener(type, outside);
    document.removeEventListener('keydown', escape);
  };
}

export function useMobilePopoverMode(): boolean {
  const [mobile, setMobile] = useState(mobilePopoverActive);

  useEffect(() => {
    const query = window.matchMedia?.(MOBILE_QUERY);
    const sync = () => setMobile(mobilePopoverActive());
    query?.addEventListener('change', sync);
    window.addEventListener('resize', sync);
    const stage = document.getElementById('sg-stage');
    const observer = stage && typeof MutationObserver !== 'undefined'
      ? new MutationObserver(sync)
      : null;
    observer?.observe(stage!, { attributes: true, attributeFilter: ['data-mobile-app'] });
    sync();
    return () => {
      query?.removeEventListener('change', sync);
      window.removeEventListener('resize', sync);
      observer?.disconnect();
    };
  }, []);

  return mobile;
}

export function useExitPresence(open: boolean): boolean {
  const [mounted, setMounted] = useState(open);

  useLayoutEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const timer = window.setTimeout(() => setMounted(false), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  return open || mounted;
}

export function useAnchoredMobilePopover({
  open,
  mobile,
  fitZoomedViewport,
  anchorRef,
  anchorSelector,
  menuRef,
  placement,
  onDismiss,
}: AnchoredPopoverOptions): void {
  useLayoutEffect(() => {
    if (!open || !mobile) return;
    const anchorRoot = anchorRef.current;
    const trigger = anchorSelector
      ? anchorRoot?.querySelector<HTMLElement>(anchorSelector)
      : anchorRoot;
    const menu = menuRef.current;
    if (!anchorRoot || !trigger || !menu) return;
    const placementRequest = new AbortController();
    const { signal } = placementRequest;
    const originScroll = window.scrollY;
    const entry = () => menu.querySelector<HTMLElement>('[aria-selected="true"]')
      ?? menu.querySelector<HTMLElement>('button:enabled');
    const keyboardOpen = trigger.matches(':focus-visible');
    let frame = 0;
    const viewport = window.visualViewport;
    const update = () => {
      if (fitZoomedViewport && viewport) {
        menu.style.maxWidth = viewport.scale > 1 ? `${Math.floor(viewport.width) - 24}px` : '';
      }
      return positionMenu(anchorRoot, menu, placement, { fixed: true, signal });
    };
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        void update();
      });
    };

    // Establish the positioned, closed style before entering, even when the
    // portal was mounted on this commit. The frozen CSS owns all motion.
    void update().then(() => {
      if (signal.aborted) return;
      if (menu.dataset.open !== 'false') menu.dataset.open = 'false';
      void menu.offsetWidth;
      menu.dataset.open = 'true';
      if (keyboardOpen && document.activeElement === trigger) entry()?.focus({ preventScroll: true });
    });
    const scroll = () => {
      if (!menu.contains(document.activeElement) && Math.abs(window.scrollY - originScroll) > 6) onDismiss();
      else schedule();
    };
    const tab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      const active = document.activeElement;
      if (active === trigger) {
        const first = entry();
        if (event.shiftKey || !first) onDismiss();
        else {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
      } else if (menu.contains(active)) {
        const items = menu.querySelectorAll<HTMLElement>('button:enabled, input:enabled:not([tabindex="-1"])');
        if (active !== items[event.shiftKey ? 0 : items.length - 1]) return;
        onDismiss(trigger);
      }
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(anchorRoot);
    resize.observe(menu);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', scroll, true);
    document.addEventListener('keydown', tab);
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    return () => {
      placementRequest.abort();
      menu.dataset.open = 'false';
      resize.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', scroll, true);
      document.removeEventListener('keydown', tab);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
    };
  }, [anchorRef, anchorSelector, fitZoomedViewport, menuRef, mobile, onDismiss, open, placement]);
}

export function MobilePopoverPortal({ children, visible, onDismiss }: MobilePopoverPortalProps) {
  const host = document.getElementById('sg-stage') ?? document.body;
  const touchRef = useRef<BackdropTouch | null>(null);
  const suppressionRef = useRef<(() => void) | null>(null);

  const clearSuppression = (): void => {
    suppressionRef.current?.();
    suppressionRef.current = null;
  };
  const suppressNextClick = (): void => {
    clearSuppression();
    // A new genuine press belongs to the next interaction, not to the swipe.
    const release = (event: Event) => { if (event.isTrusted) clear(); };
    const consume = (event: MouseEvent): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
      clear();
    };
    const timer = window.setTimeout(clear, CLICK_SUPPRESSION_MS);
    function clear(): void {
      window.clearTimeout(timer);
      document.removeEventListener('click', consume, true);
      document.removeEventListener('pointerdown', release, true);
      document.removeEventListener('keydown', release, true);
      if (suppressionRef.current === clear) suppressionRef.current = null;
    }
    suppressionRef.current = clear;
    document.addEventListener('click', consume, true);
    document.addEventListener('pointerdown', release, true);
    document.addEventListener('keydown', release, true);
  };

  useEffect(() => () => {
    touchRef.current = null;
    clearSuppression();
  }, []);

  return createPortal(
    <>
      <div
        class="sg-mobile-sheet-backdrop"
        data-header-popover-backdrop="true"
        data-open={visible ? 'true' : 'false'}
        aria-hidden="true"
        inert={visible ? undefined : true}
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 45,
          display: 'block',
          pointerEvents: visible ? 'auto' : 'none',
          touchAction: 'pan-y',
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => {
          if (event.touches.length !== 1) {
            touchRef.current = null;
            return;
          }
          const touch = event.touches[0]!;
          touchRef.current = {
            identifier: touch.identifier,
            startX: touch.clientX,
            startY: touch.clientY,
            swiped: false,
          };
        }}
        onTouchMove={(event) => {
          const tracked = touchRef.current;
          if (!tracked || tracked.swiped) return;
          const touch = [...event.touches].find(({ identifier }) => identifier === tracked.identifier);
          if (!touch || Math.hypot(touch.clientX - tracked.startX, touch.clientY - tracked.startY) <= SWIPE_THRESHOLD) return;
          tracked.swiped = true;
          event.preventDefault();
          event.stopPropagation();
          suppressNextClick();
          onDismiss();
        }}
        onTouchEnd={(event) => {
          const tracked = touchRef.current;
          if (!tracked || ![...event.changedTouches].some(({ identifier }) => identifier === tracked.identifier)) return;
          touchRef.current = null;
          if (!tracked.swiped) return;
          event.preventDefault();
          event.stopPropagation();
          suppressNextClick();
        }}
        onTouchCancel={(event) => {
          const tracked = touchRef.current;
          if (!tracked || ![...event.changedTouches].some(({ identifier }) => identifier === tracked.identifier)) return;
          touchRef.current = null;
          clearSuppression();
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          clearSuppression();
          onDismiss();
        }}
        onWheel={() => onDismiss()}
      />
      {children}
    </>,
    host,
  );
}
