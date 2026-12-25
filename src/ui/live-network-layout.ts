import { liveNetworkWindowSize } from '../core/live-network';

function isTrackVariant(cell: HTMLElement | null): boolean {
  const variant = cell?.dataset.networkVariant;
  return variant === 'atlas' || variant === 'hero';
}

function atlasTrackElement(cell: HTMLElement | null): HTMLElement | null {
  if (!isTrackVariant(cell)) return null;
  return cell!.querySelector<HTMLElement>('[data-network-track-stage="up"]')
    ?? cell!.querySelector<HTMLElement>('[data-network-track-stage]');
}

export function liveNetworkWindowForLayout(document: Document, chartWidth: number): number {
  const stage = document.getElementById('sg-stage');
  const cell = document.getElementById('network-traffic-cell');
  let overviewWidth: number | undefined;
  if (stage?.dataset.mobileApp === 'true' && stage.dataset.mobileOverview === 'tab') {
    overviewWidth = document.getElementById('hero-stage')?.clientWidth;
  } else if (isTrackVariant(cell)) {
    const trackWidth = atlasTrackElement(cell)?.offsetWidth ?? 0;
    overviewWidth = trackWidth >= 60 ? trackWidth : undefined;
  } else {
    overviewWidth = cell?.offsetWidth;
  }
  return liveNetworkWindowSize(overviewWidth || chartWidth);
}

export function observeLiveNetworkLayout(host: HTMLElement, observer: ResizeObserver | null, redraw: () => void): () => void {
  const document = host.ownerDocument;
  const stage = document.getElementById('sg-stage');
  const hero = document.getElementById('hero-stage');
  const overview = document.getElementById('overview-hero');
  let observed: HTMLElement | null = null;
  const observeTarget = () => {
    const cell = document.getElementById('network-traffic-cell');
    const next = atlasTrackElement(cell) ?? cell;
    if (observed === next) return;
    if (observed && observed !== host) observer?.unobserve(observed);
    observed = next;
    if (observed && observed !== host) observer?.observe(observed);
  };
  observeTarget();
  if (hero && hero !== host) observer?.observe(hero);
  if (!stage && !overview) return () => {};
  const mutations = new MutationObserver(() => { observeTarget(); redraw(); });
  if (stage) mutations.observe(stage, { attributeFilter: ['data-mobile-app', 'data-mobile-overview'] });
  if (overview) mutations.observe(overview, { childList: true });
  return () => mutations.disconnect();
}
