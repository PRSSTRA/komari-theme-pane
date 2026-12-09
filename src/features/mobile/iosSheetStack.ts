interface SheetStack {
  readonly regions: Map<HTMLElement, boolean>;
  readonly sheets: Map<HTMLDialogElement, HTMLElement | null>;
  readonly largeViewport: HTMLElement;
}

const stacks = new WeakMap<HTMLElement, SheetStack>();

export function topIOSSheet(stage: HTMLElement): HTMLDialogElement | null {
  if (stage.querySelector('dialog:modal')) return null;
  const stack = stacks.get(stage);
  if (!stack) return null;
  // Equal-z-index sheets paint in DOM order, including those inside a mount wrapper.
  const dialogs = stage.querySelectorAll<HTMLDialogElement>('dialog[open]');
  for (let i = dialogs.length - 1; i >= 0; i -= 1) {
    const dialog = dialogs[i]!;
    if (stack.sheets.has(dialog)) return dialog;
  }
  return null;
}

export function syncIOSSheetStack(stage: HTMLElement): void {
  const stack = stacks.get(stage);
  if (!stack) return;
  const top = topIOSSheet(stage);
  for (const sheet of stack.sheets.keys()) sheet.inert = sheet !== top;
}

export function registerIOSSheet(stage: HTMLElement, dialog: HTMLDialogElement, active: Element | null): void {
  let stack = stacks.get(stage);
  if (!stack) {
    const regions = new Map<HTMLElement, boolean>();
    for (const child of stage.children) {
      if (child instanceof HTMLElement && child.matches('header, main, footer, nav, #mobile-sheet-host')) {
        regions.set(child, child.inert);
        child.inert = true;
      }
    }
    const largeViewport = stage.ownerDocument.createElement('div');
    largeViewport.setAttribute('aria-hidden', 'true');
    largeViewport.style.cssText = 'position:fixed;top:0;left:0;width:0;height:100lvh;pointer-events:none;visibility:hidden;contain:strict';
    stage.ownerDocument.body.append(largeViewport);
    stack = { regions, sheets: new Map(), largeViewport };
    stacks.set(stage, stack);
  }
  if (active instanceof HTMLElement) {
    for (const sheet of stack.sheets.keys()) {
      if (sheet.contains(active)) stack.sheets.set(sheet, active);
    }
  }
  if (!stack.sheets.has(dialog)) stack.sheets.set(dialog, null);
}

export function unregisterIOSSheet(stage: HTMLElement, dialog: HTMLDialogElement): void {
  const stack = stacks.get(stage);
  if (stack?.sheets.delete(dialog)) {
    dialog.inert = false;
    if (stack.sheets.size === 0) {
      for (const [region, inert] of stack.regions) region.inert = inert;
      stack.largeViewport.remove();
      stacks.delete(stage);
    }
  }
  syncIOSSheetStack(stage);
}

export function iosSheetBleed(stage: HTMLElement, innerHeight: number, screenHeight: number): number {
  const large = stacks.get(stage)?.largeViewport.getBoundingClientRect().height ?? 0;
  const barDelta = Math.max(0, large - innerHeight);
  const extra = Math.max(0, screenHeight - innerHeight - 44);
  return Math.round(Math.min(130, Math.max(barDelta + 44, Math.min(extra, 112))));
}

export function rememberedIOSSheetFocus(stage: HTMLElement, sheet: HTMLDialogElement): HTMLElement | null {
  return stacks.get(stage)?.sheets.get(sheet) ?? null;
}
