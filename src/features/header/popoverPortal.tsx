import type { ComponentChildren, RefObject } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

const MOBILE_QUERY = '(pointer: coarse) and (max-width: 767px)';
const EXIT_MS = 180;
const VIEWPORT_PADDING = 12;
const POPOVER_GAP = 8;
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
  anchorRef: RefObject<HTMLElement>;
  anchorSelector?: string;
  menuRef: RefObject<HTMLElement>;
  placement: HeaderPopoverPlacement;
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

  useEffect(() => {
    if (open) {
      setMounted(true);
      return;
    }
    if (!mounted) return;
    const timer = window.setTimeout(() => setMounted(false), EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  return mounted;
}

function placePopover(anchor: HTMLElement, menu: HTMLElement, placement: HeaderPopoverPlacement): void {
  const anchorRect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const width = menuRect.width || menu.offsetWidth;
  const height = menuRect.height || menu.offsetHeight;
  const viewport = window.visualViewport;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportWidth = viewport?.width ?? window.innerWidth ?? document.documentElement.clientWidth;
  const viewportHeight = viewport?.height ?? window.innerHeight ?? document.documentElement.clientHeight;
  const viewportRight = viewportLeft + viewportWidth;
  const viewportBottom = viewportTop + viewportHeight;
  const align = placement.endsWith('start') ? 'start' : 'end';
  let x = align === 'start' ? anchorRect.left : anchorRect.right - width;
  let y = anchorRect.bottom + POPOVER_GAP;
  let side = 'bottom';

  if (y + height > viewportBottom - VIEWPORT_PADDING && anchorRect.top - height - POPOVER_GAP >= viewportTop + VIEWPORT_PADDING) {
    y = anchorRect.top - height - POPOVER_GAP;
    side = 'top';
  }
  x = Math.max(viewportLeft + VIEWPORT_PADDING, Math.min(x, viewportRight - width - VIEWPORT_PADDING));
  y = Math.max(viewportTop + VIEWPORT_PADDING, Math.min(y, viewportBottom - height - VIEWPORT_PADDING));

  menu.style.position = 'fixed';
  menu.style.left = `${Math.round(x)}px`;
  menu.style.top = `${Math.round(y)}px`;
  menu.style.right = 'auto';
  menu.style.bottom = 'auto';
  menu.style.zIndex = '50';
  menu.dataset.side = side;
  menu.dataset.align = align;
}

export function useAnchoredMobilePopover({
  open,
  mobile,
  anchorRef,
  anchorSelector,
  menuRef,
  placement,
}: AnchoredPopoverOptions): void {
  useEffect(() => {
    if (!open || !mobile) return;
    const anchorRoot = anchorRef.current;
    const anchor = anchorSelector
      ? anchorRoot?.querySelector<HTMLElement>(anchorSelector)
      : anchorRoot;
    const menu = menuRef.current;
    if (!anchor || !menu) return;
    let frame = 0;
    const update = () => placePopover(anchor, menu, placement);
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = 0;
        update();
      });
    };

    update();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    window.visualViewport?.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('scroll', schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      window.visualViewport?.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('scroll', schedule);
      menu.style.removeProperty('position');
      menu.style.removeProperty('left');
      menu.style.removeProperty('top');
      menu.style.removeProperty('right');
      menu.style.removeProperty('bottom');
      menu.style.removeProperty('z-index');
      delete menu.dataset.side;
      delete menu.dataset.align;
    };
  }, [anchorRef, anchorSelector, menuRef, mobile, open, placement]);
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
    const consume = (event: MouseEvent): void => {
      event.preventDefault();
      event.stopImmediatePropagation();
      clear();
    };
    const timer = window.setTimeout(clear, CLICK_SUPPRESSION_MS);
    function clear(): void {
      window.clearTimeout(timer);
      document.removeEventListener('click', consume, true);
      if (suppressionRef.current === clear) suppressionRef.current = null;
    }
    suppressionRef.current = clear;
    document.addEventListener('click', consume, true);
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
        onWheel={onDismiss}
      />
      {children}
    </>,
    host,
  );
}
