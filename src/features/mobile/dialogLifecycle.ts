export interface DialogLifecycleOptions {
  readonly dialog: HTMLDialogElement;
  readonly panel: HTMLElement;
  readonly stage?: HTMLElement | null;
  readonly onRequestClose?: () => void;
  readonly initialFocus?: (sheetMode: boolean) => HTMLElement | null;
}

export interface DialogLifecycleController {
  readonly sessionId: number;
  readonly sheetMode: boolean;
  readonly present: (invoker?: HTMLElement | null) => number;
  readonly dismiss: () => void;
  readonly dispose: () => void;
}

type PendingClose = { readonly sessionId: number; readonly managed: boolean };
type InertState = {
  readonly dialogs: Set<HTMLDialogElement>;
  readonly regions: Map<HTMLElement, boolean>;
};

const stageInert = new WeakMap<HTMLElement, InertState>();
const BACKGROUND_SELECTOR = 'header, main, footer, nav, #mobile-sheet-host';

function stageFor(dialog: HTMLDialogElement, explicit?: HTMLElement | null): HTMLElement | null {
  return explicit ?? dialog.closest<HTMLElement>('#sg-stage');
}

function isIOSSheet(dialog: HTMLDialogElement, explicit?: HTMLElement | null): boolean {
  const stage = stageFor(dialog, explicit);
  return stage?.dataset.mobileApp === 'true' && stage.dataset.iosSafari === 'true';
}

function registerInert(stage: HTMLElement, dialog: HTMLDialogElement): void {
  let state = stageInert.get(stage);
  if (!state) {
    const regions = new Map<HTMLElement, boolean>();
    for (const child of stage.children) {
      if (child instanceof HTMLElement && child.matches(BACKGROUND_SELECTOR)) {
        regions.set(child, child.inert);
      }
    }
    state = { dialogs: new Set(), regions };
    stageInert.set(stage, state);
  }
  state.dialogs.add(dialog);
  for (const region of state.regions.keys()) region.inert = true;
}

function unregisterInert(stage: HTMLElement, dialog: HTMLDialogElement): void {
  const state = stageInert.get(stage);
  if (!state) return;
  state.dialogs.delete(dialog);
  if (state.dialogs.size > 0) return;
  for (const [region, inert] of state.regions) region.inert = inert;
  stageInert.delete(stage);
}

function focusable(element: HTMLElement | null): element is HTMLElement {
  return Boolean(element?.isConnected && !element.matches(':disabled, [inert], [aria-hidden="true"]'));
}

export function createDialogLifecycle(options: DialogLifecycleOptions): DialogLifecycleController {
  const { dialog, panel } = options;
  const view = dialog.ownerDocument.defaultView ?? window;
  let currentSession = 0;
  let closingSession: number | null = null;
  let invoker: HTMLElement | null = null;
  let closeTimer: number | null = null;
  let openingFrames: number[] = [];
  let viewportListening = false;
  let disposed = false;
  let pressedOutside = false;
  const pendingClose: PendingClose[] = [];

  const clearOpening = (): void => {
    for (const frame of openingFrames) view.cancelAnimationFrame(frame);
    openingFrames = [];
  };
  const clearCloseTimer = (): void => {
    if (closeTimer !== null) view.clearTimeout(closeTimer);
    closeTimer = null;
  };
  const activeStage = (): HTMLElement | null => stageFor(dialog, options.stage);
  const sheetMode = (): boolean => isIOSSheet(dialog, options.stage);

  const syncViewport = (): void => {
    if (!sheetMode()) return;
    const innerHeight = Math.round(view.innerHeight || 0);
    const viewport = view.visualViewport;
    const viewportHeight = viewport ? Math.round(viewport.height) : innerHeight;
    const keyboardOpen = Boolean(viewport && innerHeight - viewportHeight > 100);
    const top = keyboardOpen
      ? Math.max(0, Math.round(viewport?.pageTop ?? viewport?.offsetTop ?? 0))
      : Math.max(0, Math.round(view.scrollY || 0));
    const screenHeight = view.screen?.height ?? innerHeight;
    const extra = Math.max(0, screenHeight - innerHeight - 44);
    const bleed = keyboardOpen ? 0 : Math.round(Math.min(130, Math.max(44, extra)));
    dialog.style.setProperty('--sg-ios-sheet-top', `${top}px`);
    dialog.style.setProperty('--sg-ios-sheet-vh', `${keyboardOpen ? viewportHeight : innerHeight}px`);
    dialog.style.setProperty('--sg-ios-sheet-bleed', `${bleed}px`);
  };
  const addViewportListeners = (): void => {
    if (viewportListening) return;
    viewportListening = true;
    view.addEventListener('resize', syncViewport, { passive: true });
    view.addEventListener('scroll', syncViewport, { passive: true });
    view.visualViewport?.addEventListener('resize', syncViewport, { passive: true });
    view.visualViewport?.addEventListener('scroll', syncViewport, { passive: true });
  };
  const removeViewportListeners = (): void => {
    if (!viewportListening) return;
    viewportListening = false;
    view.removeEventListener('resize', syncViewport);
    view.removeEventListener('scroll', syncViewport);
    view.visualViewport?.removeEventListener('resize', syncViewport);
    view.visualViewport?.removeEventListener('scroll', syncViewport);
  };
  const clearSheetState = (): void => {
    removeViewportListeners();
    const stage = activeStage();
    if (stage) unregisterInert(stage, dialog);
    dialog.removeAttribute('aria-modal');
    dialog.style.removeProperty('--sg-ios-sheet-top');
    dialog.style.removeProperty('--sg-ios-sheet-vh');
    dialog.style.removeProperty('--sg-ios-sheet-bleed');
  };
  const restoreFocus = (sessionId: number): void => {
    if (sessionId !== currentSession || dialog.open) return;
    const target = invoker;
    invoker = null;
    if (focusable(target)) target.focus({ preventScroll: true });
  };
  const completeClose = (entry: PendingClose): void => {
    if (entry.sessionId !== currentSession || dialog.open) return;
    closingSession = null;
    dialog.returnValue = '';
    clearSheetState();
    restoreFocus(entry.sessionId);
    if (!entry.managed) options.onRequestClose?.();
  };
  const nativeClose = (): void => {
    const entry = pendingClose.shift() ?? { sessionId: currentSession, managed: false };
    completeClose(entry);
  };
  const finishClose = (sessionId: number): void => {
    if (disposed || closingSession !== sessionId || currentSession !== sessionId || !dialog.open) return;
    clearCloseTimer();
    const entry = { sessionId, managed: true };
    pendingClose.push(entry);
    if (typeof dialog.close === 'function') dialog.close();
    else {
      dialog.removeAttribute('open');
      pendingClose.pop();
      completeClose(entry);
    }
  };

  const dismiss = (): void => {
    if (disposed || !dialog.open || closingSession === currentSession) return;
    const sessionId = currentSession;
    closingSession = sessionId;
    clearOpening();
    clearCloseTimer();
    dialog.dataset.open = 'false';
    const animations = typeof dialog.getAnimations === 'function'
      ? dialog.getAnimations({ subtree: true }) : [];
    const timeout = sheetMode() ? (animations.length ? 480 : 420) : 170;
    closeTimer = view.setTimeout(() => finishClose(sessionId), timeout);
    if (animations.length > 0) {
      void Promise.allSettled(animations.map((animation) => animation.finished))
        .then(() => finishClose(sessionId));
    }
  };

  const present = (nextInvoker?: HTMLElement | null): number => {
    if (disposed) return currentSession;
    currentSession += 1;
    closingSession = null;
    clearOpening();
    clearCloseTimer();
    const active = dialog.ownerDocument.activeElement;
    if (nextInvoker !== undefined) invoker = nextInvoker;
    else if (active instanceof HTMLElement && !dialog.contains(active)) invoker = active;
    dialog.dataset.open = 'false';
    const iosSheet = sheetMode();
    if (!dialog.open) {
      try {
        if (iosSheet && typeof dialog.show === 'function') dialog.show();
        else if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      } catch {
        dialog.setAttribute('open', '');
      }
    }
    if (iosSheet) {
      dialog.setAttribute('aria-modal', 'true');
      const stage = activeStage();
      if (stage) registerInert(stage, dialog);
      syncViewport();
      addViewportListeners();
    }
    const sessionId = currentSession;
    const first = view.requestAnimationFrame(() => {
      const second = view.requestAnimationFrame(() => {
        openingFrames = [];
        if (disposed || sessionId !== currentSession || closingSession !== null || !dialog.open) return;
        dialog.dataset.open = 'true';
        const target = options.initialFocus?.(iosSheet) ?? null;
        if (focusable(target)) target.focus({ preventScroll: true });
      });
      openingFrames.push(second);
    });
    openingFrames.push(first);
    return sessionId;
  };

  const requestClose = (event: Event): void => {
    event.preventDefault();
    options.onRequestClose?.();
  };
  const outside = (event: PointerEvent): boolean => {
    if (panel.contains(event.target instanceof Node ? event.target : null)) return false;
    const rect = panel.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return true;
    return event.clientX < rect.left || event.clientX > rect.right
      || event.clientY < rect.top || event.clientY > rect.bottom;
  };
  const pointerDown = (event: PointerEvent): void => { pressedOutside = outside(event); };
  const pointerUp = (event: PointerEvent): void => {
    if (pressedOutside && outside(event)) options.onRequestClose?.();
    pressedOutside = false;
  };
  const dialogPrototype = view.HTMLDialogElement?.prototype;
  const needsLightDismissFallback = !dialogPrototype || !('closedBy' in dialogPrototype);
  dialog.addEventListener('cancel', requestClose);
  dialog.addEventListener('close', nativeClose);
  if (needsLightDismissFallback) {
    dialog.addEventListener('pointerdown', pointerDown);
    dialog.addEventListener('pointerup', pointerUp);
  }

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    currentSession += 1;
    clearOpening();
    clearCloseTimer();
    dialog.removeEventListener('cancel', requestClose);
    dialog.removeEventListener('close', nativeClose);
    dialog.removeEventListener('pointerdown', pointerDown);
    dialog.removeEventListener('pointerup', pointerUp);
    clearSheetState();
    if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    if (focusable(invoker)) invoker.focus({ preventScroll: true });
    invoker = null;
    pendingClose.length = 0;
  };

  return {
    get sessionId() { return currentSession; },
    get sheetMode() { return sheetMode(); },
    present,
    dismiss,
    dispose,
  };
}
