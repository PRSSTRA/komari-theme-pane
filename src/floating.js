import { computePosition, flip, offset, shift } from '@floating-ui/dom';

export async function positionMenu(anchor, menu, placement = 'bottom-end', { fixed = false } = {}) {
  if (!anchor || !menu) return;
  if (fixed) {
    const { x, y, placement: resolved } = await computePosition(anchor, menu, {
      placement,
      strategy: 'fixed',
      middleware: [offset(8), flip({ padding: 12 }), shift({ padding: 12 })],
    });
    menu.style.left = `${Math.round(x)}px`;
    menu.style.top = `${Math.round(y)}px`;
    menu.style.right = 'auto';
    menu.style.bottom = 'auto';
    menu.dataset.side = resolved.startsWith('top') ? 'top' : 'bottom';
    menu.dataset.align = resolved.endsWith('start') ? 'start' : resolved.endsWith('end') ? 'end' : 'center';
    return;
  }
  const { x } = await computePosition(anchor, menu, {
    placement, middleware: [shift({ padding: 12 })],
  });
  menu.style.left = `${x}px`;
  menu.style.right = 'auto';
}

// The visible button and the native touch target are siblings.
function hoverTarget(node) {
  return node?.closest?.('.sg-tactile-label')?.previousElementSibling ?? node;
}

export function bindTooltips(tip) {
  let trigger;
  let timer;

  function hide() {
    clearTimeout(timer);
    if (trigger) trigger.removeAttribute('aria-describedby');
    trigger = undefined;
    tip.dataset.open = 'false';
    if (tip.matches(':popover-open')) tip.hidePopover();
  }

  const coarseTouchMedia = window.matchMedia ? window.matchMedia('(hover: none) and (pointer: coarse)') : null;
  let lastPointerType = '';

  function enter(event, target = event.target) {
    if (coarseTouchMedia?.matches || (event.type === 'focusin' && lastPointerType === 'touch')) return;
    const next = target.closest('[title], [data-tooltip]');
    if (next === trigger) return;
    hide();
    if (!next || (event.type === 'focusin' && !next.matches(':focus-visible'))) return;
    const label = next.getAttribute('title') || next.dataset.tooltip;
    if (!label) return;
    next.dataset.tooltip = label;
    next.removeAttribute('title');
    trigger = next;
    timer = setTimeout(async () => {
      if (trigger !== next || !next.isConnected) return;
      tip.textContent = label;
      tip.showPopover();
      const { x, y, placement } = await computePosition(next, tip, {
        placement: 'top', strategy: 'fixed', middleware: [offset(8), flip(), shift({ padding: 8 })],
      });
      if (trigger !== next) return;
      Object.assign(tip.style, { left: `${x}px`, top: `${y}px` });
      tip.dataset.side = placement;
      tip.dataset.open = 'true';
      next.setAttribute('aria-describedby', tip.id);
    }, event.type === 'focusin' ? 0 : 160);
  }

  document.addEventListener('pointerover', event => {
    lastPointerType = event.pointerType;
    if (event.pointerType === 'touch') return;
    document.documentElement.toggleAttribute('data-pointer-hover', true);
    enter(event, hoverTarget(event.target));
  });
  document.addEventListener('focusin', enter);
  document.addEventListener('pointerout', event => {
    if (event.pointerType !== 'touch' && trigger && !trigger.contains(hoverTarget(event.relatedTarget))) hide();
  });
  document.addEventListener('focusout', hide);
  document.addEventListener('pointerdown', event => {
    lastPointerType = event.pointerType;
    if (event.pointerType === 'touch') document.documentElement.removeAttribute('data-pointer-hover');
    hide();
  });
  document.addEventListener('scroll', hide, true);
  document.addEventListener('keydown', event => {
    lastPointerType = 'keyboard';
    if (event.key === 'Escape') hide();
  });
}
