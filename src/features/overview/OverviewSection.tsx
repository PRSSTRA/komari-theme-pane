import { useEffect } from 'preact/hooks';
import { getVisibleAlertEvents } from '../../core/events';
import {
  activePopover,
  connection,
  dismissPopover,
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

const CARD_SHELL = 'glass-panel relative flex min-w-0 flex-col overflow-hidden rounded-lg';

function fallbackGridClass(count: number): string {
  if (count === 0) return 'hidden';
  return count === 2
    ? 'relative z-10 grid w-full items-stretch gap-4 lg:grid-cols-[1.28fr_1fr]'
    : 'relative z-10 grid w-full grid-cols-1 gap-4';
}

function fallbackCardHeight(count: number, roomy: boolean): string {
  if (count === 2) return roomy ? 'h-[340px] sm:h-[360px]' : 'h-[320px] sm:h-[340px]';
  return roomy ? 'h-[320px]' : 'h-[300px]';
}

export function OverviewSection({
  overlapMode = 'cluster',
  onOpenDetail,
}: OverviewSectionProps) {
  const settings = effectiveSettings.value;
  const currentNodes = nodes.value;
  const currentLang = lang.value;
  const isLoggedIn = loggedIn.value === true;
  const isPrivate = privateSite.value;
  const showMap = settings.show_world_map;
  const showSummary = settings.show_summary_bar;
  const showEvents = settings.show_event_feed;
  const visibleAlerts = getVisibleAlertEvents(events.value, isLoggedIn, isPrivate);
  const hasAlerts = visibleAlerts.length > 0;
  const showEventPanel = showEvents && hasAlerts;
  const visibleCount = Number(showMap) + Number(showSummary) + Number(showEventPanel);
  const plan = createOverviewCarouselPlan({
    showMap,
    showSummary,
    showEvents: showEventPanel,
    hasEvents: hasAlerts,
    labels: {
      map: t(currentLang, 'mapTitle'),
      summary: t(currentLang, 'networkTitle'),
      events: t(currentLang, 'eventsTitle'),
    },
  });
  const carousel = useOverviewCarousel({
    enabled: settings.mobile_overview_inline && !showMap && !showSummary,
    mobileAppMode: mobileAppMode.value,
    plan,
  });
  const roomy = settings.card_density === 'roomy';
  const openNode = onOpenDetail ?? ((nodeId: string) => { openDetail(nodeId); });

  useEffect(() => {
    if (!showEventPanel && activePopover.peek() === 'events') {
      dismissPopover('events', null);
    }
  }, [showEventPanel]);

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

  if (showMap) {
    return (
      <section
        id="overview-hero"
        data-overview-layout="atlas"
        data-has-alerts={showEventPanel ? 'true' : undefined}
        class="sg-atlas-hero relative z-20 w-full"
      >
        <div class="sg-atlas-map-stage relative w-full">
          <WorldMapPanel
            nodes={currentNodes}
            filteredNodeIds={new Set(filteredNodes.value.map((node) => node.uuid))}
            overlapMode={overlapMode}
            theme={resolvedTheme.value}
            lang={currentLang}
            viewportMode="atlas"
            underNavbar
            hasBottomOverlay={showSummary}
            hasEventCapsule={showEventPanel}
            showClock={settings.show_map_clock}
            showSolarTerminator={settings.show_solar_terminator}
            mobileAppMode={mobileAppMode.value}
            onSelectNode={openNode}
          />
          {showEventPanel && (
            <div class="sg-atlas-event-dock" data-has-summary={showSummary ? 'true' : undefined}>
              <EventFeedPanel
                nodes={currentNodes}
                events={events.value}
                filter={eventFilter.value}
                loggedIn={isLoggedIn}
                privateSite={isPrivate}
                connection={connection.value}
                lang={currentLang}
                variant="capsule"
                onFilterChange={(value) => { eventFilter.value = value; }}
                onSelectNode={openNode}
              />
            </div>
          )}
        </div>
        {showSummary && (
          <div class="sg-atlas-network-dock" data-has-alerts={showEventPanel ? 'true' : undefined}>
            <NetworkPanel
              nodes={currentNodes}
              frames={liveNetworkFrames.value}
              theme={resolvedTheme.value}
              lang={currentLang}
              variant="atlas"
            />
          </div>
        )}
      </section>
    );
  }

  if (showSummary) {
    return (
      <section
        id="overview-hero"
        data-overview-layout="network"
        data-has-alerts={showEventPanel ? 'true' : undefined}
        class="sg-atlas-hero sg-net-hero-section relative z-20 w-full"
      >
        <NetworkPanel
          nodes={currentNodes}
          frames={liveNetworkFrames.value}
          theme={resolvedTheme.value}
          lang={currentLang}
          variant="hero"
        />
        {showEventPanel && (
          <div class="sg-net-hero-event-dock">
            <EventFeedPanel
              nodes={currentNodes}
              events={events.value}
              filter={eventFilter.value}
              loggedIn={isLoggedIn}
              privateSite={isPrivate}
              connection={connection.value}
              lang={currentLang}
              variant="capsule"
              onFilterChange={(value) => { eventFilter.value = value; }}
              onSelectNode={openNode}
            />
          </div>
        )}
      </section>
    );
  }

  return <>
    <section
      id="overview-hero"
      ref={carousel.trackRef}
      data-overview-layout="cards"
      class={fallbackGridClass(visibleCount)}
      aria-label={carousel.active ? (currentLang === 'en' ? 'Overview highlights' : '概览卡片轮播') : undefined}
    >
      {showSummary && (
        <NetworkPanel
          nodes={currentNodes}
          frames={liveNetworkFrames.value}
          theme={resolvedTheme.value}
          lang={currentLang}
          class={`${CARD_SHELL} order-1 ${roomy ? 'h-[340px] sm:h-[360px]' : 'h-[320px] sm:h-[340px]'}`}
        />
      )}
      {showEventPanel && (
        <EventFeedPanel
          nodes={currentNodes}
          events={events.value}
          filter={eventFilter.value}
          loggedIn={isLoggedIn}
          privateSite={isPrivate}
          connection={connection.value}
          lang={currentLang}
          onFilterChange={(value) => { eventFilter.value = value; }}
          onSelectNode={openNode}
          class={`${CARD_SHELL} ${visibleCount === 2 ? 'order-2' : 'order-1'} ${fallbackCardHeight(visibleCount, roomy)}`}
          innerClass="flex h-full min-h-0 flex-1 flex-col"
        />
      )}
    </section>
    <div id="overview-carousel-controls" class="sg-overview-carousel-controls" hidden={!carousel.active}>
      <nav
        id="overview-carousel-markers"
        class="sg-overview-carousel-pill"
        aria-label={currentLang === 'en' ? 'Choose overview slide' : '切换概览卡片'}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
          event.preventDefault();
          const delta = event.key === 'ArrowRight' ? 1 : -1;
          const next = Math.max(0, Math.min(plan.items.length - 1, carousel.activeIndex + delta));
          carousel.scrollTo(next);
          event.currentTarget.querySelector<HTMLButtonElement>(`[data-carousel-idx="${next}"]`)
            ?.focus({ preventScroll: true });
        }}
      >
        {plan.items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            class="sg-carousel-dot"
            data-carousel-idx={index}
            aria-label={currentLang === 'en' ? `Show ${item.label}` : `查看${item.label}`}
            aria-current={index === carousel.activeIndex ? 'true' : undefined}
            onClick={() => carousel.scrollTo(index)}
          >
            <span
              class="sg-carousel-dot-bar"
              aria-hidden="true"
              style={`--sg-dot-p:${carouselDotProgress(index, carousel.continuousPosition).toFixed(4)}`}
            />
          </button>
        ))}
      </nav>
      <p id="overview-carousel-status" class="sr-only" role="status" aria-live="polite">
        {carousel.status}
      </p>
    </div>
  </>;
}
