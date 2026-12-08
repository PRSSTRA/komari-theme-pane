import { Fragment, h, type ComponentChildren, type JSX, type Ref } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

const ERROR_PATTERN = [30, 50, 30, 50, 40];
const CONTROL_SELECTOR = 'button[data-tactile]';
const TARGET_SELECTOR = `${CONTROL_SELECTOR}, .sg-tactile-label, [data-tactile-row]`;
const errorCleanups = new WeakMap<HTMLElement, () => void>();
const locallyBoundLabels = new WeakSet<HTMLLabelElement>();
const nativeTapClicks = new WeakSet<Event>();
let activation: HTMLButtonElement | null = null;
let activationTimer: ReturnType<typeof setTimeout> | undefined;
let pendingLabel: HTMLLabelElement | null = null;

type TactileKind = 'tap' | 'error' | 'result';

function canVibrate(): boolean {
  return typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
}

export function supportsNativeTactileSwitch(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof HTMLInputElement !== 'undefined' &&
    !canVibrate() &&
    navigator.maxTouchPoints > 0 &&
    'switch' in HTMLInputElement.prototype
  );
}

export function vibrateTap(duration = 6): void {
  if (canVibrate()) navigator.vibrate(duration);
}

export function clearTactileError(target: HTMLElement): void {
  errorCleanups.get(target)?.();
}

export function showTactileError(target: HTMLElement, touch: boolean): () => void {
  clearTactileError(target);
  if (!target.isConnected) return () => undefined;

  const reducedMotion =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (touch && canVibrate()) navigator.vibrate(ERROR_PATTERN);
  if (reducedMotion) return () => undefined;

  void target.offsetWidth; // Commit the removal before restarting the same animation.
  target.classList.add('sg-tactile-error');

  let timer: ReturnType<typeof setTimeout> | undefined;
  let cleaned = false;
  const cleanup = (): void => {
    if (cleaned) return;
    cleaned = true;
    clearTimeout(timer);
    target.removeEventListener('animationend', finish);
    target.removeEventListener('animationcancel', finish);
    target.classList.remove('sg-tactile-error');
    if (errorCleanups.get(target) === cleanup) errorCleanups.delete(target);
  };
  const finish = (event: Event): void => {
    if (event.target !== target) return;
    const name = Reflect.get(event, 'animationName');
    if (typeof name === 'string' && name !== 'sg-tactile-error') return;
    const animations =
      typeof target.getAnimations === 'function' ? target.getAnimations() : [];
    const stillRunning = animations.some((animation) => {
      return (
        Reflect.get(animation, 'animationName') === 'sg-tactile-error' &&
        animation.playState === 'running'
      );
    });
    if (!stillRunning) cleanup();
  };

  target.addEventListener('animationend', finish);
  target.addEventListener('animationcancel', finish);
  timer = setTimeout(cleanup, 800);
  errorCleanups.set(target, cleanup);
  return cleanup;
}

function rememberActivation(button: HTMLButtonElement): void {
  clearTimeout(activationTimer);
  activation = button;
  activationTimer = setTimeout(() => {
    if (activation === button) activation = null;
  }, 0);
}

export function tactileActivation(button: HTMLButtonElement | null): boolean {
  return button !== null && activation === button;
}

function activateNativeLabel(
  event: MouseEvent,
  label: HTMLLabelElement,
  isTouch: boolean,
  shouldPulse?: () => boolean,
): void {
  event.stopPropagation();
  const sibling = label.previousElementSibling;
  if (!(sibling instanceof HTMLButtonElement) || !event.isTrusted || sibling.matches(':disabled')) {
    event.preventDefault();
  } else if (!isTouch || shouldPulse?.() === false) {
    event.preventDefault();
    if (isTouch) rememberActivation(sibling);
    sibling.click();
  } else {
    pendingLabel = label;
  }
}

function bindNativeTactileLabel(label: HTMLLabelElement, shouldPulse: () => boolean): () => void {
  locallyBoundLabels.add(label);
  const onClick = (event: MouseEvent): void => {
    activateNativeLabel(event, label, nativeTapClicks.has(event), shouldPulse);
  };
  label.addEventListener('click', onClick);
  return () => {
    locallyBoundLabels.delete(label);
    label.removeEventListener('click', onClick);
    if (pendingLabel === label) pendingLabel = null;
  };
}

interface TouchPress {
  target: Element;
  id: number;
  x: number;
  y: number;
  released?: boolean;
}

function closestTarget(target: EventTarget | null): Element | null {
  return target instanceof Element ? target.closest(TARGET_SELECTOR) : null;
}

export function bindTactileControls(root: Document = document): () => void {
  let press: TouchPress | null = null;
  const moved = (event: PointerEvent): boolean => {
    return press !== null && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8;
  };
  const onPointerDown = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (!pointer.isTrusted) return;
    const target = closestTarget(pointer.target);
    press = pointer.pointerType === 'touch' && target
      ? { target, id: pointer.pointerId, x: pointer.clientX, y: pointer.clientY }
      : null;
  };
  const onPointerMove = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (press?.id === pointer.pointerId && moved(pointer)) press = null;
  };
  const onPointerCancel = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (press?.id === pointer.pointerId) press = null;
  };
  const onPointerUp = (event: Event): void => {
    const pointer = event as PointerEvent;
    if (pointer.isTrusted && press?.id === pointer.pointerId) press.released = !moved(pointer);
  };
  const onKeyDown = (event: Event): void => {
    if (event.isTrusted) press = null;
  };
  const onSwitchEvent = (event: Event): void => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.matches('.sg-tactile-switch')) return;
    const label = input.parentElement;
    if (!(label instanceof HTMLLabelElement) || !label.matches('.sg-tactile-label')) return;
    event.stopPropagation();
    if (!event.isTrusted || event.type !== 'change' || pendingLabel !== label) return;
    pendingLabel = null;
    const button = label.previousElementSibling;
    if (!(button instanceof HTMLButtonElement)) return;
    rememberActivation(button);
    button.click();
  };
  const onClick = (event: Event): void => {
    const mouse = event as MouseEvent;
    const target = closestTarget(mouse.target);
    if (
      mouse.target instanceof Element &&
      mouse.target.matches('.sg-tactile-switch') &&
      target?.matches('.sg-tactile-label')
    ) {
      mouse.stopPropagation();
      return;
    }
    const pointerType = Reflect.get(mouse, 'pointerType');
    const pointerId = Reflect.get(mouse, 'pointerId');
    const isTouch = Boolean(
      mouse.isTrusted &&
      press?.released &&
      press.target === target &&
      !moved(mouse as PointerEvent) &&
      (pointerType === 'touch' ? pointerId === press.id : mouse.detail > 0),
    );
    if (mouse.isTrusted) {
      press = null;
      activation = null;
    }
    pendingLabel = null;

    if (target instanceof HTMLLabelElement && target.matches('.sg-tactile-label')) {
      if (locallyBoundLabels.has(target)) {
        if (isTouch) nativeTapClicks.add(mouse);
      } else {
        activateNativeLabel(mouse, target, isTouch);
      }
      return;
    }

    const button = target?.matches(CONTROL_SELECTOR)
      ? target
      : target?.querySelector(CONTROL_SELECTOR);
    if (!isTouch || !(button instanceof HTMLButtonElement) || button.matches(':disabled')) return;
    rememberActivation(button);
    if (button.dataset.tactile === 'tap') vibrateTap();
  };

  root.addEventListener('pointerdown', onPointerDown, true);
  root.addEventListener('pointermove', onPointerMove, true);
  root.addEventListener('pointercancel', onPointerCancel, true);
  root.addEventListener('pointerup', onPointerUp, true);
  root.addEventListener('keydown', onKeyDown, true);
  root.addEventListener('input', onSwitchEvent, true);
  root.addEventListener('change', onSwitchEvent, true);
  root.addEventListener('click', onClick, true);

  return () => {
    root.removeEventListener('pointerdown', onPointerDown, true);
    root.removeEventListener('pointermove', onPointerMove, true);
    root.removeEventListener('pointercancel', onPointerCancel, true);
    root.removeEventListener('pointerup', onPointerUp, true);
    root.removeEventListener('keydown', onKeyDown, true);
    root.removeEventListener('input', onSwitchEvent, true);
    root.removeEventListener('change', onSwitchEvent, true);
    root.removeEventListener('click', onClick, true);
    press = null;
    pendingLabel = null;
    clearTimeout(activationTimer);
    activation = null;
  };
}

export interface TactileButtonProps
  extends Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  children?: ComponentChildren;
  buttonRef?: Ref<HTMLButtonElement>;
  tactile: TactileKind;
  nativePulse?: () => boolean;
  tactileRow?: boolean;
}

function tactileLabelVNode(ref: { current: HTMLLabelElement | null }) {
  const switchProps: JSX.InputHTMLAttributes<HTMLInputElement> & { switch: boolean } = {
    class: 'sg-tactile-switch',
    type: 'checkbox',
    switch: true,
    tabIndex: -1,
    'aria-hidden': 'true',
  };
  return h(
    'label',
    { ref, class: 'sg-tactile-label', 'aria-hidden': 'true' },
    h('span', { class: 'sg-tactile-hit' }),
    h('input', switchProps),
  );
}

export function TactileButton({
  children,
  buttonRef,
  tactile,
  nativePulse,
  tactileRow,
  type = 'button',
  ...props
}: TactileButtonProps) {
  const label = useRef<HTMLLabelElement>(null);
  useLayoutEffect(() => {
    if (label.current && nativePulse) return bindNativeTactileLabel(label.current, nativePulse);
  }, [nativePulse]);
  const button = h('button', { ...props, ref: buttonRef, type, 'data-tactile': tactile }, children);
  if (!supportsNativeTactileSwitch() || (tactile !== 'tap' && !nativePulse)) return button;
  const proxy = tactileLabelVNode(label);
  return tactileRow ? h(Fragment, null, button, proxy) : h('span', { class: 'sg-tactile-control' }, button, proxy);
}
