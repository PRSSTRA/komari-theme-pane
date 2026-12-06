const canVibrate = typeof navigator.vibrate === 'function';
const hasNativeSwitch = !canVibrate && navigator.maxTouchPoints > 0 && 'switch' in HTMLInputElement.prototype;
const switchMarkup = '<input class="sg-tactile-switch" type="checkbox" switch tabindex="-1" aria-hidden="true">';
export const nativeTactileLabel = hasNativeSwitch
  ? `<label class="sg-tactile-label" aria-hidden="true"><span class="sg-tactile-hit"></span>${switchMarkup}</label>` : '';

export function createNativeTactileLabel() {
  if (!hasNativeSwitch) return null;
  const label = document.createElement('label');
  label.innerHTML = switchMarkup;
  return label;
}

export function renderTactileControl(buttonMarkup) {
  return hasNativeSwitch ? `<span class="sg-tactile-control">${buttonMarkup}${nativeTactileLabel}</span>` : buttonMarkup;
}

export function vibrateTap(duration = 6) {
  if (canVibrate) navigator.vibrate(duration);
}

const errorPattern = [30, 50, 30, 50, 40];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const controlSelector = 'button[data-tactile]';
const targetSelector = `${controlSelector}, .sg-tactile-label, [data-tactile-row]`;
let activation;
let pendingLabel;
const locallyBoundLabels = new WeakSet();
const nativeTapClicks = new WeakSet();

function rememberActivation(button) {
  activation = button;
  // Native submit/invalid events follow the button click in the same task.
  setTimeout(() => { if (activation === button) activation = null; }, 0);
}

export function tactileActivation(button) {
  return button != null && activation === button;
}

export function showTactileError(target, touch) {
  if (!touch || !target.isConnected) return;
  if (!reducedMotion.matches) {
    if (target.classList.contains('sg-tactile-error')) {
      target.classList.remove('sg-tactile-error');
      void target.offsetWidth;
    }
    target.classList.add('sg-tactile-error');
  }
  if (canVibrate) navigator.vibrate(errorPattern);
}

function activateNativeLabel(event, label, isTouch, shouldPulse) {
  event.stopPropagation();
  const button = label.previousElementSibling;
  if (!event.isTrusted || button.matches(':disabled')) {
    event.preventDefault();
  } else if (!isTouch || shouldPulse?.() === false) {
    event.preventDefault();
    if (isTouch) rememberActivation(button);
    button.click();
  } else {
    pendingLabel = label;
  }
}

export function bindNativeTactileControl(button, shouldPulse) {
  if (!hasNativeSwitch) return;
  const label = button.nextElementSibling;
  locallyBoundLabels.add(label);
  // Like the map, let the actual hit surface handle the trusted click.
  label.addEventListener('click', (event) => {
    activateNativeLabel(event, label, nativeTapClicks.has(event), shouldPulse);
  });
}

export function bindTactileControls() {
  if (hasNativeSwitch) {
    for (const button of document.querySelectorAll('button[data-tactile="tap"]')) {
      const host = document.createElement('span');
      host.className = 'sg-tactile-control';
      button.before(host);
      host.append(button);
      host.insertAdjacentHTML('beforeend', nativeTactileLabel);
    }
  }

  // WebKit can deliver a touch tap as a compatibility mouse click. As on
  // the map, take its modality from the actual pointerdown, not the click.
  let press;
  document.addEventListener('pointerdown', (event) => {
    if (!event.isTrusted) return;
    const target = event.target.closest?.(targetSelector);
    press = event.pointerType === 'touch' && target ? {
      target, id: event.pointerId, x: event.clientX, y: event.clientY,
    } : null;
  }, true);
  const moved = (event) => Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8;
  document.addEventListener('pointermove', (event) => {
    if (press?.id === event.pointerId && moved(event)) press = null;
  }, true);
  document.addEventListener('pointercancel', (event) => {
    if (press?.id === event.pointerId) press = null;
  }, true);
  document.addEventListener('pointerup', (event) => {
    if (event.isTrusted && press?.id === event.pointerId) press.released = !moved(event);
  }, true);
  document.addEventListener('keydown', (event) => {
    if (event.isTrusted) press = null;
  }, true);

  if (hasNativeSwitch) {
    const onSwitchEvent = (event) => {
      const label = event.target.parentElement;
      if (!event.target.matches?.('.sg-tactile-switch') || !label.matches('.sg-tactile-label')) return;
      event.stopPropagation();
      if (event.type !== 'change' || pendingLabel !== label) return;
      pendingLabel = null;
      // Run the original control only once native activation has completed.
      // Its handler may immediately remove this label (e.g. unpinning a badge).
      // The semantic click still bubbles to existing outside-click handlers.
      const button = label.previousElementSibling;
      rememberActivation(button);
      button.click();
    };
    document.addEventListener('input', onSwitchEvent, true);
    document.addEventListener('change', onSwitchEvent, true);
  }

  document.addEventListener('click', (event) => {
    const target = event.target.closest?.(targetSelector);
    if (event.target.matches?.('.sg-tactile-switch') && target?.matches('.sg-tactile-label')) {
      event.stopPropagation();
      return;
    }
    const isTouch = event.isTrusted && press?.released && press.target === target && !moved(event)
      // WebKit can send a compatibility MouseEvent without the touch pointer ID.
      && (event.pointerType === 'touch' ? event.pointerId === press.id : event.detail > 0);
    if (event.isTrusted) {
      press = null;
      activation = null;
    }
    pendingLabel = null;

    if (target?.matches('.sg-tactile-label')) {
      if (locallyBoundLabels.has(target)) {
        if (isTouch) nativeTapClicks.add(event);
      } else {
        activateNativeLabel(event, target, isTouch);
      }
      return;
    }

    const button = target?.matches(controlSelector) ? target : target?.querySelector(controlSelector);
    if (!isTouch || !button || button.matches(':disabled')) return;
    rememberActivation(button);
    if (button.dataset.tactile === 'tap') vibrateTap();
  }, true);

  const clearShake = (event) => {
    if (event.animationName !== 'sg-tactile-error') return;
    // A repeated error can start a new shake before the old cancel event arrives.
    const target = event.target;
    if (!target.getAnimations().some(animation =>
      animation.animationName === 'sg-tactile-error' && animation.playState === 'running')) {
      target.classList.remove('sg-tactile-error');
    }
  };
  document.addEventListener('animationend', clearShake);
  document.addEventListener('animationcancel', clearShake);
}
