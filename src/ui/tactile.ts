import { h, type ComponentChildren, type JSX } from 'preact';

const ERROR_PATTERN = [30, 50, 30, 50, 40];
const CONTROL_SELECTOR = 'button[data-tactile]';
const TARGET_SELECTOR = `${CONTROL_SELECTOR}, .sg-tactile-label, [data-tactile-row]`;
const errorCleanups = new WeakMap<HTMLElement, () => void>();
const locallyBoundLabels = new WeakSet<HTMLLabelElement>();
const nativeTapClicks = new WeakSet<Event>();
let activation: HTMLButtonElement | null = null;
let activationTimer: ReturnType<typeof setTimeout> | undefined;
let pendingLabel: HTMLLabelElement | null = null;

export type TactileKind = 'tap' | 'error';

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

const SWITCH_MARKUP =
  '<input class="sg-tactile-switch" type="checkbox" switch tabindex="-1" aria-hidden="true">';

export const nativeTactileLabel = supportsNativeTactileSwitch()
  ? `<label class="sg-tactile-label" aria-hidden="true"><span class="sg-tactile-hit"></span>${SWITCH_MARKUP}</label>`
  : '';

export function createNativeTactileLabel(): HTMLLabelElement | null {
  if (!supportsNativeTactileSwitch()) return null;
  const label = document.createElement('label');
  label.className = 'sg-tactile-label';
  label.setAttribute('aria-hidden', 'true');
  const hit = document.createElement('span');
  hit.className = 'sg-tactile-hit';
  const input = document.createElement('input');
  input.className = 'sg-tactile-switch';
  input.type = 'checkbox';
  input.setAttribute('switch', '');
  input.tabIndex = -1;
  input.setAttribute('aria-hidden', 'true');
  label.append(hit, input);
  return label;
}

export function renderTactileControl(buttonMarkup: string): string {
  return supportsNativeTactileSwitch()
    ? `<span class="sg-tactile-control">${buttonMarkup}${nativeTactileLabel}</span>`
    : buttonMarkup;
}

export function vibrateTap(duration = 6): void {
  if (canVibrate()) navigator.vibrate(duration);
}

export function clearTactileError(target: HTMLElement): void {
  errorCleanups.get(target)?.();
}

export function showTactileError(target: HTMLElement, touch: boolean): () => void {
  clearTactileError(target);
  if (!touch || !target.isConnected) return () => undefined;

  const reducedMotion =
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reducedMotion) {
    if (target.classList.contains('sg-tactile-error')) {
      target.classList.remove('sg-tactile-error');
      void target.offsetWidth;
    }
    target.classList.add('sg-tactile-error');
  }
  if (canVibrate()) navigator.vibrate(ERROR_PATTERN);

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
  if (!(sibling instanceof HTMLButtonElement) || !event.isTrusted || sibling.disabled) {
    event.preventDefault();
  } else if (!isTouch || shouldPulse?.() === false) {
    event.preventDefault();
    if (isTouch) rememberActivation(sibling);
    sibling.click();
  } else {
    pendingLabel = label;
  }
}

export function bindNativeTactileControl(
  button: HTMLButtonElement,
  shouldPulse?: () => boolean,
): () => void {
  if (!supportsNativeTactileSwitch()) return () => undefined;
  const label = button.nextElementSibling;
  if (!(label instanceof HTMLLabelElement) || !label.matches('.sg-tactile-label')) {
    return () => undefined;
  }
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
  const wrapped: Array<{ host: HTMLSpanElement; button: HTMLButtonElement }> = [];
  if (supportsNativeTactileSwitch()) {
    for (const button of root.querySelectorAll<HTMLButtonElement>('button[data-tactile="tap"]')) {
      if (button.parentElement?.matches('.sg-tactile-control')) continue;
      const label = createNativeTactileLabel();
      if (!label) continue;
      const host = root.createElement('span');
      host.className = 'sg-tactile-control';
      button.before(host);
      host.append(button, label);
      wrapped.push({ host, button });
    }
  }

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
    if (event.type !== 'change' || pendingLabel !== label) return;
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
    if (!isTouch || !(button instanceof HTMLButtonElement) || button.disabled) return;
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
    for (const { host, button } of wrapped) {
      if (!host.isConnected) continue;
      host.before(button);
      host.remove();
    }
  };
}

export interface TactileButtonProps
  extends Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  children?: ComponentChildren;
  tactile?: TactileKind;
}

function tactileLabelVNode() {
  const switchProps: JSX.InputHTMLAttributes<HTMLInputElement> & { switch: boolean } = {
    class: 'sg-tactile-switch',
    type: 'checkbox',
    switch: true,
    tabIndex: -1,
    'aria-hidden': 'true',
  };
  return h(
    'label',
    { class: 'sg-tactile-label', 'aria-hidden': 'true' },
    h('span', { class: 'sg-tactile-hit' }),
    h('input', switchProps),
  );
}

export function TactileButton({
  children,
  tactile = 'tap',
  type = 'button',
  ...props
}: TactileButtonProps) {
  const button = h('button', { ...props, type, 'data-tactile': tactile }, children);
  if (!supportsNativeTactileSwitch()) return button;
  return h('span', { class: 'sg-tactile-control' }, button, tactileLabelVNode());
}
