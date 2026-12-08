import { useEffect } from 'preact/hooks';

type GestureMode = 'idle' | 'pending' | 'scroll' | 'drag' | 'ignore';
type Sample = { readonly y: number; readonly time: number };

export interface SheetSwipeDismissOptions {
  panel: HTMLElement;
  modal: HTMLElement;
  getScrollElement?: () => HTMLElement | null;
  onDismiss: () => void;
  enabled?: boolean | (() => boolean);
}

export interface SheetSwipeDismissController {
  readonly state: () => GestureMode;
  readonly cancel: () => void;
  readonly stopInput: () => void;
  readonly dispose: () => void;
}

function isEnabled(value: SheetSwipeDismissOptions['enabled']): boolean {
  return typeof value === 'function' ? value() : value !== false;
}

function touchById(touches: TouchList, identifier: number): Touch | null {
  for (let index = 0; index < touches.length; index += 1) {
    const touch = touches[index];
    if (touch?.identifier === identifier) return touch;
  }
  return null;
}

export function attachSheetSwipeDismiss(
  options: SheetSwipeDismissOptions,
): SheetSwipeDismissController {
  const { panel, modal } = options;
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  let mode: GestureMode = 'idle';
  let touchId: number | null = null;
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let dragOriginY = 0;
  let currentY = 0;
  let startedOnHead = false;
  let startedAtTop = false;
  let scrollAncestors: HTMLElement[] = [];
  let samples: Sample[] = [];
  let lockedScroll: { element: HTMLElement; overflowY: string } | null = null;
  let settleTimer: number | null = null;
  let transitionEnd: ((event: TransitionEvent) => void) | null = null;
  let disposed = false;

  const scrollElement = (): HTMLElement => options.getScrollElement?.() ?? panel;
  const interactiveHeadTarget = (target: EventTarget | null): boolean =>
    target instanceof Element && Boolean(target.closest(
      "button, a, input, select, textarea, [role='switch'], [role='slider'], .sg-tactile-label",
    ));
  const nativeInputTarget = (target: EventTarget | null): boolean =>
    target instanceof Element && Boolean(target.closest(
      "input[type='range'], select, textarea, [role='slider']",
    ));

  const collectScrollAncestors = (target: EventTarget | null, root: HTMLElement): HTMLElement[] => {
    const result: HTMLElement[] = [];
    let element = target instanceof HTMLElement ? target : null;
    while (element && element !== panel) {
      const overflow = getComputedStyle(element).overflowY;
      if (
        (overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay') &&
        element.scrollHeight > element.clientHeight + 1
      ) {
        result.push(element);
      }
      if (element === root) break;
      element = element.parentElement;
    }
    if (!result.includes(root)) result.push(root);
    return result;
  };
  const ancestorsAtTop = (): boolean => scrollAncestors.every((element) => element.scrollTop <= 1);

  const unlockScroll = (): void => {
    if (!lockedScroll) return;
    lockedScroll.element.style.overflowY = lockedScroll.overflowY;
    lockedScroll = null;
  };
  const clearSettle = (): void => {
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    settleTimer = null;
    if (transitionEnd) panel.removeEventListener('transitionend', transitionEnd);
    transitionEnd = null;
  };
  const scheduleSettle = (duration: number): void => {
    clearSettle();
    const finish = (): void => {
      clearSettle();
      if (mode !== 'drag') panel.style.transition = '';
    };
    transitionEnd = (event): void => {
      if (event.target === panel && event.propertyName === 'transform') finish();
    };
    panel.addEventListener('transitionend', transitionEnd);
    settleTimer = window.setTimeout(finish, duration + 90);
  };
  const setBackdropProgress = (distance: number): void => {
    const height = Math.max(200, panel.offsetHeight || 500);
    const progress = Math.min(1, Math.max(0, distance / (height * 0.9)));
    modal.dataset.dragging = 'true';
    modal.style.setProperty('--sg-sheet-backdrop', (1 - progress).toFixed(3));
  };
  const clearBackdrop = (): void => {
    delete modal.dataset.dragging;
    modal.style.removeProperty('--sg-sheet-backdrop');
  };
  const pushSample = (y: number, time: number): void => {
    samples.push({ y, time });
    while (samples.length > 2 && time - (samples[0]?.time ?? time) > 100) samples.shift();
  };
  const releaseVelocity = (endTime: number): number => {
    const recent = samples.filter((sample) => endTime - sample.time <= 100);
    const last = recent.at(-1);
    const beforeLast = recent.at(-2);
    if (!last || !beforeLast || endTime - last.time > 80) return 0;
    let anchor = beforeLast;
    const finalSign = Math.sign(last.y - beforeLast.y);
    for (let index = recent.length - 2; index >= 0; index -= 1) {
      const previous = recent[index];
      const next = recent[index + 1];
      if (!previous || !next || last.time - previous.time > 80) break;
      const stepSign = Math.sign(next.y - previous.y);
      if (finalSign !== 0 && stepSign !== 0 && stepSign !== finalSign) break;
      anchor = previous;
    }
    const elapsed = last.time - anchor.time;
    return elapsed > 0 ? (last.y - anchor.y) / elapsed : 0;
  };
  const enterDrag = (
    originY: number,
    time: number,
    scroll: HTMLElement,
    lockInnerScroll: boolean,
  ): void => {
    clearSettle();
    mode = 'drag';
    dragOriginY = originY;
    currentY = 0;
    samples = [{ y: originY, time }];
    panel.style.transition = 'none';
    if (lockInnerScroll && lockedScroll?.element !== scroll) {
      unlockScroll();
      lockedScroll = { element: scroll, overflowY: scroll.style.overflowY };
      scroll.scrollTop = 0;
      scroll.style.overflowY = 'hidden';
    }
    setBackdropProgress(0);
  };
  const applyDrag = (clientY: number, time: number): void => {
    pushSample(clientY, time);
    currentY = Math.max(0, clientY - dragOriginY);
    panel.style.transform = `translate3d(0, ${currentY}px, 0)`;
    setBackdropProgress(currentY);
  };
  const cancelGesture = (): void => {
    mode = 'idle';
    touchId = null;
    pointerId = null;
    currentY = 0;
    scrollAncestors = [];
    samples = [];
    clearSettle();
    unlockScroll();
    clearBackdrop();
    panel.style.transition = '';
    panel.style.transform = '';
  };

  const finishGesture = (cancelled = false): void => {
    const dragging = mode === 'drag';
    mode = 'idle';
    touchId = null;
    pointerId = null;
    unlockScroll();
    if (!dragging) {
      samples = [];
      return;
    }
    const velocity = cancelled ? 0 : releaseVelocity(performance.now());
    const height = Math.max(200, panel.offsetHeight || 500);
    const projectedY = currentY + velocity * 220;
    const distanceThreshold = Math.min(180, height * 0.34);
    const projectedThreshold = Math.min(260, height * 0.42);
    const dismiss = !cancelled && velocity >= -0.25 && (
      (velocity >= 0.55 && currentY >= 24) ||
      currentY >= distanceThreshold ||
      (velocity > 0.15 && currentY >= 36 && projectedY >= projectedThreshold)
    );
    clearBackdrop();

    if (dismiss) {
      const remaining = Math.max(0, height - currentY);
      const speed = Math.max(0.65, velocity);
      const duration = reducedMotion?.matches
        ? 1
        : Math.round(Math.max(180, Math.min(340, (remaining / speed) * 0.75)));
      panel.style.transition = `transform ${duration}ms cubic-bezier(0.32, 0.72, 0, 1)`;
      panel.style.transform = '';
      scheduleSettle(duration);
      options.onDismiss();
    } else if (currentY > 0) {
      const duration = reducedMotion?.matches ? 1 : 360;
      panel.style.transition = `transform ${duration}ms cubic-bezier(0.22, 1, 0.36, 1)`;
      panel.style.transform = '';
      scheduleSettle(duration);
    } else {
      panel.style.transition = '';
      panel.style.transform = '';
    }
    currentY = 0;
    samples = [];
  };

  const onTouchStart = (event: TouchEvent): void => {
    if (!isEnabled(options.enabled) || event.touches.length !== 1 || nativeInputTarget(event.target)) {
      cancelGesture();
      return;
    }
    const touch = event.touches[0];
    if (!touch) return;
    const target = event.target instanceof Element ? event.target : null;
    const onHandle = Boolean(target?.closest('.sg-sheet-handle-bar'));
    const onHead = Boolean(target?.closest('.sg-sheet-drag-head')) && !interactiveHeadTarget(target);
    const scroll = scrollElement();
    touchId = touch.identifier;
    pointerId = null;
    startX = lastX = touch.clientX;
    startY = lastY = touch.clientY;
    currentY = 0;
    startedOnHead = onHandle || onHead;
    scrollAncestors = startedOnHead ? [] : collectScrollAncestors(target, scroll);
    startedAtTop = startedOnHead || ancestorsAtTop();
    samples = [];
    if (onHandle) enterDrag(touch.clientY, performance.now(), scroll, false);
    else mode = 'pending';
  };

  const onTouchMove = (event: TouchEvent): void => {
    if (touchId === null || mode === 'idle' || mode === 'ignore') return;
    if (!isEnabled(options.enabled)) { cancelGesture(); return; }
    if (event.touches.length > 1) {
      finishGesture(true);
      return;
    }
    const touch = touchById(event.touches, touchId);
    if (!touch) return;
    const time = performance.now();
    const dx = touch.clientX - startX;
    const dy = touch.clientY - startY;
    const stepX = touch.clientX - lastX;
    const stepY = touch.clientY - lastY;
    lastX = touch.clientX;
    lastY = touch.clientY;
    const scroll = scrollElement();
    if (mode === 'pending') {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        mode = 'ignore';
        return;
      }
      if (Math.abs(dy) < 1.5) return;
      if (dy > 0 && dy >= Math.abs(dx) && (startedOnHead || (startedAtTop && ancestorsAtTop()))) {
        if (event.cancelable) event.preventDefault();
        enterDrag(touch.clientY, time, scroll, !event.cancelable);
        return;
      }
      if (startedOnHead) {
        mode = 'ignore';
        return;
      }
      mode = 'scroll';
    }
    if (mode === 'scroll') {
      if (stepY > 0 && Math.abs(stepY) >= Math.abs(stepX) && ancestorsAtTop()) {
        if (event.cancelable) event.preventDefault();
        enterDrag(touch.clientY, time, scroll, !event.cancelable);
      }
      return;
    }
    if (mode === 'drag') {
      if (event.cancelable) event.preventDefault();
      applyDrag(touch.clientY, time);
    }
  };

  const onTouchEnd = (event: TouchEvent): void => {
    if (touchId === null || !touchById(event.changedTouches, touchId)) return;
    if (!isEnabled(options.enabled)) { cancelGesture(); return; }
    finishGesture(event.type === 'touchcancel');
  };

  const onPointerDown = (event: PointerEvent): void => {
    if (!isEnabled(options.enabled) || event.pointerType === 'touch' || event.button !== 0
      || nativeInputTarget(event.target) || interactiveHeadTarget(event.target)) return;
    const target = event.target instanceof Element ? event.target : null;
    const handle = Boolean(target?.closest('.sg-sheet-handle-bar'));
    startedOnHead = handle || Boolean(target?.closest('.sg-sheet-drag-head'));
    const scroll = scrollElement();
    scrollAncestors = startedOnHead ? [] : collectScrollAncestors(target, scroll);
    if (!ancestorsAtTop()) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    if (handle) enterDrag(startY, performance.now(), scroll, false);
    else mode = 'pending';
  };
  const onPointerMove = (event: PointerEvent): void => {
    if (pointerId !== event.pointerId || event.pointerType === 'touch') return;
    if (!isEnabled(options.enabled)) { cancelGesture(); return; }
    const dx = event.clientX - startX, dy = event.clientY - startY;
    const now = performance.now();
    if (mode === 'pending') {
      if (dy > 6 && Math.abs(dy) > Math.abs(dx) * 1.2 && ancestorsAtTop()) {
        enterDrag(event.clientY, now, scrollElement(), false);
      } else if (Math.abs(dx) > 10 || dy < -6) {
        pointerId = null;
        mode = 'idle';
        return;
      } else return;
    }
    if (mode === 'drag') applyDrag(event.clientY, now);
  };
  const onPointerEnd = (event: PointerEvent): void => {
    if (pointerId !== event.pointerId || event.pointerType === 'touch') return;
    if (isEnabled(options.enabled)) finishGesture(event.type === 'pointercancel');
    else cancelGesture();
  };

  panel.addEventListener('touchstart', onTouchStart, { passive: true });
  panel.addEventListener('touchmove', onTouchMove, { passive: false });
  panel.addEventListener('touchend', onTouchEnd, { passive: true });
  panel.addEventListener('touchcancel', onTouchEnd, { passive: true });
  panel.addEventListener('pointerdown', onPointerDown);
  panel.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerEnd);
  window.addEventListener('pointercancel', onPointerEnd);

  const stopInput = (): void => {
    panel.removeEventListener('touchstart', onTouchStart);
    panel.removeEventListener('touchmove', onTouchMove);
    panel.removeEventListener('touchend', onTouchEnd);
    panel.removeEventListener('touchcancel', onTouchEnd);
    panel.removeEventListener('pointerdown', onPointerDown);
    panel.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerEnd);
    window.removeEventListener('pointercancel', onPointerEnd);
    if (mode !== 'idle') cancelGesture();
  };

  return { state: () => mode, cancel: cancelGesture, stopInput, dispose: () => {
    if (disposed) return;
    disposed = true;
    stopInput();
    cancelGesture();
  } };
}

export function useSheetSwipeDismiss(options: SheetSwipeDismissOptions | null): void {
  useEffect(() => {
    if (!options) return undefined;
    const controller = attachSheetSwipeDismiss(options);
    return () => controller.dispose();
  }, [options]);
}
