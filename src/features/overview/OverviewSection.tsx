import { useEffect } from 'preact/hooks';
import {
  connection,
  effectiveSettings,
  eventFilter,
  events,
  filteredNodes,
  lang,
  liveNetworkFrames,
  loggedIn,
  mobileAppMode,
  nodes,
  openDetail,
  privateSite,
  resolvedTheme,
} from '../../core/store';
import { t } from '../../core/i18n';
import type { MapOverlapMode } from '../../core/types';
import { EventFeedPanel } from './EventFeedPanel';
import { NetworkPanel } from './NetworkPanel';
import {
  carouselDotProgress,
  createOverviewCarouselPlan,
  useOverviewCarousel,
} from './useOverviewCarousel';
import { WorldMapPanel } from './WorldMapPanel';

export interface OverviewSectionProps {
  readonly overlapMode?: MapOverlapMode;
  readonly onOpenDetail?: (nodeId: string, trigger: HTMLElement) => void;
}

function gridClass(count: number, showMap: boolean): string {
  if (count === 0) return 'hidden';
  if (count === 3) {
    return 'relative z-10 grid w-full items-stretch gap-4 lg:grid-cols-[1.5fr_1fr] xl:grid-cols-[1.45fr_0.95fr_0.82fr]';
  }
  if (count === 2 && showMap) {
    return 'relative z-10 grid w-full items-stretch gap-4 lg:grid-cols-[1.58fr_1fr]';
  }
  if (count === 2) {
    return 'relative z-10 grid w-full items-stretch gap-4 lg:grid-cols-[1.28fr_1fr]';
  }
  return 'relative z-10 grid w-full grid-cols-1 gap-4';
}

function networkClass(count: number, showMap: boolean, roomy: boolean): string {
  const shell = 'glass-panel relative flex min-w-0 flex-col overflow-hidden rounded-lg';
  if (count === 3) {
    return `${shell} order-3 ${roomy ? 'h-[300px]' : 'h-[280px]'} lg:col-span-2 xl:order-2 xl:col-span-1 xl:h-full xl:min-h-0`;
  }
  if (showMap) {
    return `${shell} order-2 h-full ${roomy ? 'min-h-[300px]' : 'min-h-[280px]'} lg:min-h-0`;
  }
  return `${shell} order-1 ${roomy ? 'h-[340px] sm:h-[360px]' : 'h-[320px] sm:h-[340px]'}`;
}

function eventClasses(
  count: number,
  showMap: boolean,
  roomy: boolean,
): { panel: string; inner: string } {
  const shell = 'glass-panel relative flex min-w-0 flex-col overflow-hidden rounded-lg';
  if (count === 3) {
    return {
      panel: `${shell} order-2 ${roomy ? 'min-h-[260px]' : 'min-h-[240px]'} lg:min-h-0 xl:order-3`,
      inner: `flex ${roomy ? 'max-h-[280px]' : 'max-h-[260px]'} min-h-0 flex-1 flex-col lg:absolute lg:inset-0 lg:max-h-none`,
    };
  }
  if (count === 2 && showMap) {
    return {
      panel: `${shell} order-2 ${roomy ? 'min-h-[280px]' : 'min-h-[260px]'} lg:min-h-0`,
      inner: `flex ${roomy ? 'max-h-[280px]' : 'max-h-[260px]'} min-h-0 flex-1 flex-col lg:absolute lg:inset-0 lg:max-h-none`,
    };
  }
  if (count === 2) {
    return {
      panel: `${shell} order-2 ${roomy ? 'h-[340px] sm:h-[360px]' : 'h-[320px] sm:h-[340px]'}`,
      inner: 'flex h-full min-h-0 flex-1 flex-col',
    };
  }
  return {
    panel: `${shell} order-1 ${roomy ? 'h-[320px]' : 'h-[300px]'}`,
    inner: 'flex h-full min-h-0 flex-1 flex-col',
  };
}

export function OverviewSection({
  overlapMode = 'cluster',
  onOpenDetail,
}: OverviewSectionProps) {
  const settings = effectiveSettings.value;
  const currentNodes = nodes.value;
  const currentLang = lang.value;
  const isLoggedIn = loggedIn.value;
  const showMap = settings.show_world_map;
  const showSummary = settings.show_summary_bar;
  const showEvents = settings.show_event_feed;
  const visibleCount = Number(showMap) + Number(showSummary) + Number(showEvents);
  const eligibleEvents = events.value.filter((item) => isLoggedIn || item.type !== 'expiring');
  const plan = createOverviewCarouselPlan({
    showMap,
    showSummary,
    showEvents,
    hasEvents: eligibleEvents.length > 0,
    labels: {
      map: t(currentLang, 'mapTitle'),
      summary: t(currentLang, 'networkTitle'),
      events: t(currentLang, 'eventsTitle'),
    },
  });
  const carousel = useOverviewCarousel({
    enabled: settings.mobile_overview_inline,
    mobileAppMode: mobileAppMode.value,
    plan,
  });
  const roomy = settings.card_density === 'roomy';
  const eventLayout = eventClasses(visibleCount, showMap, roomy);
  const openNode = onOpenDetail ?? ((nodeId: string) => { openDetail(nodeId); });
  const mapViewportMode = carousel.active
    ? 'carousel'
    : visibleCount === 1 ? 'standalone' : 'grid';

  useEffect(() => {
    const stage = document.getElementById('sg-stage');
    if (!stage) return;
    const previous = stage.getAttribute('data-overview-carousel');
    stage.setAttribute('data-overview-carousel', String(carousel.active));
    return () => {
      if (previous === null) stage.removeAttribute('data-overview-carousel');
      else stage.setAttribute('data-overview-carousel', previous);
    };
  }, [carousel.active]);

  useEffect(() => {
    const panel = document.getElementById('world-map-panel');
    if (!showMap || !panel) return;
    panel.classList.add('order-1');
    return () => panel.classList.remove('order-1');
  }, [showMap]);

  return <>
    <section id="overview-hero" ref={carousel.trackRef} class={gridClass(visibleCount, showMap)}
      aria-label={carousel.active ? (currentLang === 'en' ? 'Overview highlights' : '概览卡片轮播') : undefined}>
      {showMap && <WorldMapPanel nodes={currentNodes}
        filteredNodeIds={new Set(filteredNodes.value.map((node) => node.uuid))}
        overlapMode={overlapMode} theme={resolvedTheme.value} lang={currentLang}
        viewportMode={mapViewportMode}
        showClock={settings.show_map_clock} showSolarTerminator={settings.show_solar_terminator}
        mobileAppMode={mobileAppMode.value} onSelectNode={openNode}/>} 
      {showSummary && <NetworkPanel nodes={currentNodes} frames={liveNetworkFrames.value}
        theme={resolvedTheme.value} lang={currentLang} showTotalTraffic={settings.show_total_traffic}
        class={networkClass(visibleCount, showMap, roomy)}/>} 
      {showEvents && <EventFeedPanel nodes={currentNodes} events={events.value}
        filter={eventFilter.value} loggedIn={isLoggedIn} privateSite={privateSite.value}
        connection={connection.value} lang={currentLang}
        onFilterChange={(value) => { eventFilter.value = value; }} onSelectNode={openNode}
        class={eventLayout.panel} innerClass={eventLayout.inner}/>} 
    </section>
    <div id="overview-carousel-controls" class="sg-overview-carousel-controls"
      hidden={!carousel.active}>
      <nav id="overview-carousel-markers" class="sg-overview-carousel-pill"
        aria-label={currentLang === 'en' ? 'Choose overview slide' : '切换概览卡片'}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const delta = event.key === 'ArrowRight' ? 1 : -1;
          const next = Math.max(0, Math.min(plan.items.length - 1, carousel.activeIndex + delta));
          carousel.scrollTo(next);
          event.currentTarget.querySelector<HTMLButtonElement>(`[data-carousel-idx="${next}"]`)
            ?.focus({ preventScroll: true });
        }}>
        {plan.items.map((item, index) => <button key={item.id} type="button"
          class="sg-carousel-dot" data-carousel-idx={index}
          aria-label={currentLang === 'en' ? `Show ${item.label}` : `查看${item.label}`}
          aria-current={index === carousel.activeIndex ? 'true' : undefined}
          onClick={() => carousel.scrollTo(index)}>
          <span class="sg-carousel-dot-bar" aria-hidden="true"
            style={`--sg-dot-p:${carouselDotProgress(index, carousel.continuousPosition).toFixed(4)}`}/>
        </button>)}
      </nav>
      <p id="overview-carousel-status" class="sr-only" role="status" aria-live="polite">
        {carousel.status}
      </p>
    </div>
  </>;
}
