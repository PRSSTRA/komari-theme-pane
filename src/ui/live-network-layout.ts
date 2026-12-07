import { liveNetworkWindowSize } from '../core/live-network';

export function liveNetworkWindowForLayout(document: Document, chartWidth: number): number {
  const stage = document.getElementById('sg-stage');
  const overviewWidth = stage?.dataset.mobileApp === 'true' && stage.dataset.mobileOverview === 'tab'
    ? document.getElementById('hero-stage')?.clientWidth
    : document.getElementById('network-traffic-cell')?.offsetWidth;
  return liveNetworkWindowSize(overviewWidth || chartWidth);
}

export function observeLiveNetworkLayout(host: HTMLElement, observer: ResizeObserver | null, redraw: () => void): () => void {
  const document = host.ownerDocument;
  const stage = document.getElementById('sg-stage');
  const hero = document.getElementById('hero-stage');
  const overview = document.getElementById('overview-hero');
  let cell: HTMLElement | null = null;
  const observeCell = () => {
    const next = document.getElementById('network-traffic-cell');
    if (cell === next) return;
    if (cell && cell !== host) observer?.unobserve(cell);
    cell = next;
    if (cell && cell !== host) observer?.observe(cell);
  };
  observeCell();
  if (hero) observer?.observe(hero);
  if (!stage && !overview) return () => {};
  const mutations = new MutationObserver(() => { observeCell(); redraw(); });
  if (stage) mutations.observe(stage, { attributeFilter: ['data-mobile-app', 'data-mobile-overview'] });
  if (overview) mutations.observe(overview, { childList: true });
  return () => mutations.disconnect();
}
