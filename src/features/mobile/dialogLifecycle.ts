import { attachSheetSwipeDismiss, type SheetSwipeDismissController } from './useSheetSwipeDismiss';
import { iosSheetBleed, registerIOSSheet, rememberedIOSSheetFocus, syncIOSSheetStack,
  topIOSSheet, unregisterIOSSheet } from './iosSheetStack';

export interface DialogLifecycleOptions {
  readonly dialog: HTMLDialogElement;
  readonly panel: HTMLElement;
  readonly stage?: HTMLElement | null;
  readonly onRequestClose?: () => void;
  readonly initialFocus?: (sheetMode: boolean) => HTMLElement | null;
  readonly scrollElement?: () => HTMLElement | null;
  readonly onExitComplete?: () => void;
}

export interface DialogLifecycleController {
  readonly present: (invoker?: HTMLElement | null) => number;
  readonly dismiss: (signedIn?: boolean) => void;
  readonly dispose: () => void;
}

type PendingClose = { readonly sessionId: number; readonly managed: boolean };
function focusable(element: HTMLElement | null): element is HTMLElement {
  if (!element?.isConnected || element === element.ownerDocument.body) return false;
  for (let current: HTMLElement | null = element; current; current = current.parentElement) {
    if (
      current.hidden
      || current.inert
      || current.getAttribute('aria-hidden') === 'true'
      || current.matches(':disabled')
    ) return false;
    const style = current.ownerDocument.defaultView?.getComputedStyle(current);
    if (style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse') {
      return false;
    }
  }
  let hasExtent = false;
  for (const { width, height } of element.getClientRects()) {
    if (width && height) return true;
    if (width || height) hasExtent = true;
  }
  if (hasExtent) return false;
  const { width, height } = element.ownerDocument.documentElement.getBoundingClientRect();
  return !width && !height;
}

function fallbackFocus(dialog: HTMLDialogElement, signedIn: boolean): HTMLElement | null {
  const selectors = signedIn ? ['#dock-btn-admin', '#btn-admin'] : [];
  if (dialog.id === 'auth-modal') selectors.push('#btn-auth');
  if (dialog.id === 'managed-drawer') selectors.push('#btn-managed');
  selectors.push('#search-input', 'header input', 'header button', 'header a[href]');
  for (const selector of selectors) {
    for (const candidate of dialog.ownerDocument.querySelectorAll<HTMLElement>(selector)) {
      if (!dialog.contains(candidate) && focusable(candidate)) return candidate;
    }
  }
  return null;
}

function closingAnimations(dialog: HTMLDialogElement, panel: HTMLElement): Animation[] {
  return (dialog.getAnimations?.({ subtree: true }) ?? []).filter(({ effect }) => {
    const target = (effect as KeyframeEffect | null)?.target;
    return target === panel || target === dialog
      || (target && 'element' in target && target.element === dialog);
  });
}

const SHEET_TOP = '--sg-ios-sheet-top';
const SHEET_HEIGHT = '--sg-ios-sheet-vh';
const SHEET_BLEED = '--sg-ios-sheet-bleed';
const VIEWPORT_EVENTS = ['resize', 'scroll'] as const;

export function createDialogLifecycle(options: DialogLifecycleOptions): DialogLifecycleController {
  const { dialog, panel } = options;
  const view = dialog.ownerDocument.defaultView ?? window;
  let currentSession = 0;
  let closedSession = 0;
  let closingSession: number | null = null;
  let invoker: HTMLElement | null = null;
  let previousFocus: Element | null = null;
  let sheetStage: HTMLElement | null = null;
  let authBrowseY: number | null = null;
  let authKeyboardHeight = 0;
  let signedIn = false;
  let closeTimer: number | null = null;
  let openingFrames: number[] = [];
  let viewportListening = false;
  let disposed = false;
  let pressedOutside = false;
  let closeRequestedSession: number | null = null;
  let swipe: SheetSwipeDismissController | undefined;
  const releaseSwipe = (): void => { swipe?.dispose(); swipe = undefined; };
  const pendingClose: PendingClose[] = [];

  const clearOpening = (): void => {
    for (const frame of openingFrames) view.cancelAnimationFrame(frame);
    openingFrames = [];
  };
  const clearCloseTimer = (): void => {
    if (closeTimer !== null) view.clearTimeout(closeTimer);
    closeTimer = null;
  };
  const activeStage = () => options.stage ?? dialog.closest<HTMLElement>('#sg-stage');
  const restoreAuthScroll = (): void => {
    if (authBrowseY !== null && view.scrollY !== authBrowseY) view.scrollTo(view.scrollX, authBrowseY);
  };

  const syncViewport = (event?: Event): void => {
    const stage = sheetStage;
    if (stage?.dataset.mobileApp !== 'true') return;
    const innerHeight = Math.round(view.innerHeight || 0);
    const viewport = view.visualViewport;
    const viewportHeight = viewport ? Math.round(viewport.height) : innerHeight;
    // Safari reports both heights in the same CSS pixels, including after a pinch.
    const keyboardOpen = Boolean(viewport && innerHeight - viewportHeight > 100);
    if (!keyboardOpen && authBrowseY !== null) {
      if (authKeyboardHeight) restoreAuthScroll();
      // Keep the position the user reached while panning the zoomed document.
      if (viewport && viewport.scale !== 1) authBrowseY = view.scrollY;
    }
    const revealCode = authBrowseY !== null && keyboardOpen
      && (authKeyboardHeight !== viewportHeight || event?.type === 'focusin');
    if (authBrowseY !== null) authKeyboardHeight = keyboardOpen ? viewportHeight : 0;
    const top = keyboardOpen ? viewport?.pageTop ?? viewport?.offsetTop ?? 0 : view.scrollY;
    const bleed = keyboardOpen ? 0 : iosSheetBleed(stage, view.innerHeight || 0, view.screen.height);
    dialog.style.setProperty(SHEET_TOP, `${Math.max(0, Math.round(top))}px`);
    dialog.style.setProperty(SHEET_HEIGHT, `${keyboardOpen ? viewportHeight : innerHeight}px`);
    dialog.style.setProperty(SHEET_BLEED, `${bleed}px`);
    // Leave room for the native caret reveal at the end of the form without
    // moving the document. Don't override a manual scroll or act on each key.
    if (revealCode && panel.querySelector('#auth-otp:focus')) {
      panel.scrollTop = panel.scrollHeight - panel.clientHeight;
    }
  };
  const setViewportListening = (listen: boolean): void => {
    if (viewportListening === listen) return;
    viewportListening = listen;
    const method = listen ? 'addEventListener' : 'removeEventListener';
    for (const event of VIEWPORT_EVENTS) {
      view[method](event, syncViewport);
      view.visualViewport?.[method](event, syncViewport);
    }
    if (authBrowseY !== null) dialog[method]('focusin', syncViewport);
  };
  const clearSheetState = (): void => {
    setViewportListening(false);
    if (!sheetStage) return;
    unregisterIOSSheet(sheetStage, dialog);
    sheetStage = null;
    if (authKeyboardHeight) restoreAuthScroll();
    authKeyboardHeight = 0;
    authBrowseY = null;
    dialog.removeAttribute('aria-modal');
    dialog.style.removeProperty(SHEET_TOP);
    dialog.style.removeProperty(SHEET_HEIGHT);
    dialog.style.removeProperty(SHEET_BLEED);
  };
  const restoreFocus = (): void => {
    const stage = activeStage();
    if (stage) syncIOSSheetStack(stage);
    const sheet = stage && topIOSSheet(stage);
    const active = dialog.ownerDocument.activeElement;
    let target: HTMLElement | null = null;
    if (sheet && stage) {
      if (!sheet.contains(active)) {
        const remembered = rememberedIOSSheetFocus(stage, sheet);
        target = sheet.contains(invoker) && focusable(invoker) ? invoker
          : focusable(remembered) ? remembered : sheet.querySelector<HTMLElement>('[autofocus]');
      }
    } else if (!stage?.querySelector('dialog:modal') && (
      active === previousFocus || !(active instanceof HTMLElement) || !focusable(active) || dialog.contains(active)
    )) {
      target = !signedIn && focusable(invoker) ? invoker : fallbackFocus(dialog, signedIn);
    }
    invoker = previousFocus = null;
    target?.focus({ preventScroll: true });
  };
  const requestCloseOnce = (): void => {
    if (disposed || closeRequestedSession === currentSession) return;
    closeRequestedSession = currentSession;
    options.onRequestClose?.();
  };
  const completeClose = (entry: PendingClose): void => {
    closedSession = entry.sessionId;
    if (entry.sessionId !== currentSession || dialog.open) return;
    closingSession = null;
    releaseSwipe();
    dialog.returnValue = '';
    clearSheetState();
    restoreFocus();
    options.onExitComplete?.();
    if (!entry.managed) requestCloseOnce();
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

  const dismiss = (authorized = false): void => {
    if (disposed || !dialog.open || closingSession === currentSession) return;
    signedIn = authorized;
    const sessionId = currentSession;
    closingSession = sessionId;
    clearOpening();
    clearCloseTimer();
    dialog.dataset.open = 'false';
    panel.inert = true;
    pressedOutside = false;
    swipe?.stopInput();
    setViewportListening(false);
    const isMobile = activeStage()?.dataset.mobileApp === 'true';
    const drawer = dialog.id === 'managed-drawer';
    const animations = closingAnimations(dialog, panel);
    const reduced = view.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced && animations.length === 0) {
      finishClose(sessionId);
      return;
    }
    const fallback = drawer ? 480 : isMobile ? (animations.length ? 480 : 420) : 170;
    closeTimer = view.setTimeout(() => finishClose(sessionId), fallback);
    if (animations.length > 0) {
      void Promise.allSettled(animations.map((animation) => animation.finished))
        .then(() => finishClose(sessionId));
    }
  };

  const present = (nextInvoker?: HTMLElement | null): number => {
    if (disposed) return currentSession;
    if (!dialog.open && closedSession !== currentSession && pendingClose.at(-1)?.sessionId !== currentSession) {
      pendingClose.push({ sessionId: currentSession, managed: false });
    }
    currentSession += 1;
    signedIn = false;
    closingSession = null;
    closeRequestedSession = null;
    clearOpening();
    clearCloseTimer();
    pressedOutside = false;
    releaseSwipe();
    panel.inert = false;
    const active = dialog.ownerDocument.activeElement;
    previousFocus = active;
    invoker = nextInvoker !== undefined
      ? nextInvoker
      : active instanceof HTMLElement && !dialog.contains(active) ? active : null;
    const reentering = dialog.open;
    dialog.dataset.open = String(reentering);
    const stage = activeStage();
    if (!dialog.open) {
      // A new native opening must not inherit a previous show() registration.
      clearSheetState();
      try {
        if (stage?.dataset.mobileApp === 'true' && stage.dataset.iosSafari === 'true'
          && typeof dialog.show === 'function') {
          sheetStage = stage;
          if (dialog.id === 'auth-modal') authBrowseY = view.scrollY;
          registerIOSSheet(stage, dialog, active);
          dialog.setAttribute('aria-modal', 'true');
          syncViewport();
          // Don't let show() scroll an offscreen entrance target into view.
          dialog.inert = true;
          dialog.show();
        } else if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      } catch {
        dialog.setAttribute('open', '');
      }
    }
    if (sheetStage) {
      if (reentering) syncViewport();
      setViewportListening(true);
    }
    if (stage) syncIOSSheetStack(stage);
    if (stage?.dataset.mobileApp === 'true' && panel !== dialog) {
      swipe = attachSheetSwipeDismiss({
        panel, modal: dialog, getScrollElement: options.scrollElement,
        enabled: () => dialog.dataset.open === 'true' && activeStage()?.dataset.mobileApp === 'true',
        onDismiss: requestCloseOnce,
      });
    }
    const sessionId = currentSession;
    const commitEntrance = (): void => {
      openingFrames = [];
      if (disposed || sessionId !== currentSession || closingSession !== null || !dialog.open) return;
      dialog.dataset.open = 'true';
      const target = options.initialFocus?.(activeStage()?.dataset.mobileApp === 'true') ?? null;
      if (focusable(target)) target.focus({ preventScroll: true });
    };
    if (reentering) {
      commitEntrance();
      return sessionId;
    }
    const first = view.requestAnimationFrame(() => {
      openingFrames = [view.requestAnimationFrame(commitEntrance)];
    });
    openingFrames.push(first);
    return sessionId;
  };

  const swipeSheet = dialog.id === 'managed-drawer' || dialog.id === 'detail-modal';
  const swipeOnly = (): boolean => swipeSheet && activeStage()?.dataset.mobileApp === 'true';
  const requestClose = (event: Event): void => {
    event.preventDefault();
    if (!pressedOutside || !swipeOnly()) requestCloseOnce();
  };
  const requestSheetEscape = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || !dialog.open) return;
    pressedOutside = false;
    // Native top-layer dialogs keep their cancel event; older WebKit needs Escape for show().
    const stage = activeStage();
    if (stage && topIOSSheet(stage) === dialog && !('closedBy' in dialog)) requestClose(event);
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
    pressedOutside = pressedOutside && outside(event);
    if (swipeOnly()) return; // Keep this through native light-dismiss's cancel event.
    if (pressedOutside) requestCloseOnce();
    pressedOutside = false;
  };
  const pointerCancel = (): void => { pressedOutside = false; };
  dialog.addEventListener('cancel', requestClose);
  dialog.addEventListener('close', nativeClose);
  dialog.addEventListener('pointerdown', pointerDown);
  dialog.addEventListener('pointerup', pointerUp);
  dialog.addEventListener('pointercancel', pointerCancel);
  dialog.ownerDocument.addEventListener('keydown', requestSheetEscape);

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    currentSession += 1;
    clearOpening();
    clearCloseTimer();
    releaseSwipe();
    dialog.removeEventListener('cancel', requestClose);
    dialog.removeEventListener('close', nativeClose);
    dialog.removeEventListener('pointerdown', pointerDown);
    dialog.removeEventListener('pointerup', pointerUp);
    dialog.removeEventListener('pointercancel', pointerCancel);
    dialog.ownerDocument.removeEventListener('keydown', requestSheetEscape);
    if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
    clearSheetState();
    restoreFocus();
    pendingClose.length = 0;
  };

  return {
    present,
    dismiss,
    dispose,
  };
}
