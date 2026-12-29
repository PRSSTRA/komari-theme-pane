import {
  autoUpdate,
  computePosition,
  flip,
  offset,
  shift,
  size,
  type Placement,
} from '@floating-ui/dom';

export interface PositionMenuOptions {
  fixed?: boolean;
  signal?: AbortSignal;
}

export async function positionMenu(
  anchor: Element | null,
  menu: HTMLElement | null,
  placement: Placement = 'bottom-end',
  { fixed = false, signal }: PositionMenuOptions = {},
): Promise<void> {
  if (!anchor || !menu) return;

  if (!fixed) menu.style.removeProperty('--sg-menu-space');
  const result = await computePosition(anchor, menu, {
    placement,
    strategy: fixed ? 'fixed' : 'absolute',
    middleware: [
      offset(8),
      flip({ padding: 12 }),
      shift({ padding: 12 }),
      !fixed && size({
        padding: 12,
        apply({ availableHeight }) {
          if (!signal?.aborted) menu.style.setProperty('--sg-menu-space', `${Math.max(0, Math.floor(availableHeight))}px`);
        },
      }),
    ],
  });
  if (signal?.aborted) return;
  menu.style.left = `${Math.round(result.x)}px`;
  menu.style.top = `${Math.round(result.y)}px`;
  menu.style.right = 'auto';
  menu.style.bottom = 'auto';
  menu.dataset.side = result.placement.startsWith('top') ? 'top' : 'bottom';
  menu.dataset.align = result.placement.endsWith('start')
    ? 'start'
    : result.placement.endsWith('end')
      ? 'end'
      : 'center';
}

function eventElement(target: EventTarget | null): Element | null {
  return target instanceof Element ? target : null;
}

function hoverTarget(target: EventTarget | null): Element | null {
  const element = eventElement(target);
  if (!element) return null;
  return element.closest('.sg-tactile-label')?.previousElementSibling ?? element;
}

function openPopover(tip: HTMLElement): void {
  if (typeof tip.showPopover !== 'function') return;
  try {
    tip.showPopover();
  } catch {
    // The data-open state remains the fallback where the Popover API is unavailable.
  }
}

function closePopover(tip: HTMLElement): void {
  if (typeof tip.hidePopover !== 'function') return;
  try {
    tip.hidePopover();
  } catch {
    // Calling hidePopover on a closed popover is harmless for this controller.
  }
}

export type DisposeTooltips = () => void;

export function bindTooltips(
  tip: HTMLElement,
  root: Document = document,
): DisposeTooltips {
  const view = root.defaultView ?? window;
  let trigger: Element | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  let stopAutoUpdate: (() => void) | undefined;
  let lastPointerType = '';
  let disposed = false;

  const cancelPositioning = (): void => {
    stopAutoUpdate?.();
    stopAutoUpdate = undefined;
    if (frame) view.cancelAnimationFrame(frame);
    frame = 0;
  };

  const hide = (): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    cancelPositioning();
    if (trigger?.getAttribute('aria-describedby') === tip.id) {
      trigger.removeAttribute('aria-describedby');
    }
    trigger = null;
    tip.dataset.open = 'false';
    closePopover(tip);
  };

  const show = (next: Element, label: string): void => {
    if (disposed || trigger !== next || !next.isConnected) return;
    tip.textContent = label;
    openPopover(tip);
    tip.dataset.open = 'true';
    next.setAttribute('aria-describedby', tip.id);

    const update = (): void => {
      if (frame) view.cancelAnimationFrame(frame);
      frame = view.requestAnimationFrame(() => {
        frame = 0;
        void computePosition(next, tip, {
          placement: 'top',
          strategy: 'fixed',
          middleware: [offset(8), flip(), shift({ padding: 8 })],
        }).then(({ x, y, placement }) => {
          if (disposed || trigger !== next) return;
          tip.style.left = `${x}px`;
          tip.style.top = `${y}px`;
          tip.dataset.side = placement;
        });
      });
    };

    stopAutoUpdate = autoUpdate(next, tip, update);
  };

  const enter = (event: Event, candidate: EventTarget | null = event.target): void => {
    if (event.type === 'focusin' && lastPointerType === 'touch') return;
    const mapped = hoverTarget(candidate);
    const next = mapped?.closest('[data-tooltip]') ?? null;
    if (next === trigger) return;
    hide();
    if (!next) return;
    if (event.type === 'focusin' && !next.matches(':focus-visible')) return;
    const label = next.getAttribute('data-tooltip');
    if (!label) return;
    trigger = next;
    timer = setTimeout(() => show(next, label), event.type === 'focusin' ? 0 : 160);
  };

  const onPointerOver = (event: Event): void => {
    const pointer = event as PointerEvent;
    lastPointerType = pointer.pointerType;
    if (pointer.pointerType === 'touch') return;
    root.documentElement.toggleAttribute('data-pointer-hover', true);
    enter(pointer, hoverTarget(pointer.target));
  };
  const onPointerOut = (event: Event): void => {
    const pointer = event as PointerEvent;
    const related = hoverTarget(pointer.relatedTarget);
    if (pointer.pointerType !== 'touch' && trigger && !trigger.contains(related)) hide();
  };
  const onPointerDown = (event: Event): void => {
    const pointer = event as PointerEvent;
    lastPointerType = pointer.pointerType;
    if (pointer.pointerType === 'touch') {
      root.documentElement.removeAttribute('data-pointer-hover');
    }
    hide();
  };
  const onKeyDown = (event: Event): void => {
    const keyboard = event as KeyboardEvent;
    lastPointerType = 'keyboard';
    if (keyboard.key === 'Escape') hide();
  };

  root.addEventListener('pointerover', onPointerOver);
  root.addEventListener('focusin', enter);
  root.addEventListener('pointerout', onPointerOut);
  root.addEventListener('focusout', hide);
  root.addEventListener('pointerdown', onPointerDown);
  root.addEventListener('scroll', hide, true);
  root.addEventListener('keydown', onKeyDown);

  return () => {
    if (disposed) return;
    disposed = true;
    hide();
    root.removeEventListener('pointerover', onPointerOver);
    root.removeEventListener('focusin', enter);
    root.removeEventListener('pointerout', onPointerOut);
    root.removeEventListener('focusout', hide);
    root.removeEventListener('pointerdown', onPointerDown);
    root.removeEventListener('scroll', hide, true);
    root.removeEventListener('keydown', onKeyDown);
  };
}
