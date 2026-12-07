import type { RefObject } from 'preact';
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';

export type OverviewSlideId = 'map' | 'summary' | 'events';

export interface OverviewCarouselItem {
  readonly id: OverviewSlideId;
  readonly label: string;
}

export interface OverviewCarouselPlan {
  readonly items: readonly OverviewCarouselItem[];
  readonly priorityIndex: number;
}

export interface OverviewCarouselPlanOptions {
  readonly showMap: boolean;
  readonly showSummary: boolean;
  readonly showEvents: boolean;
  readonly hasEvents: boolean;
  readonly labels: Readonly<Record<OverviewSlideId, string>>;
}

export interface UseOverviewCarouselOptions {
  readonly enabled: boolean;
  readonly mobileAppMode: boolean;
  readonly plan: OverviewCarouselPlan;
}

export interface OverviewCarouselState {
  readonly active: boolean;
  readonly activeIndex: number;
  readonly continuousPosition: number;
  readonly status: string;
  readonly trackRef: RefObject<HTMLElement>;
  readonly scrollTo: (index: number) => void;
}

interface CarouselRuntime {
  active: boolean;
  activeIndex: number;
  items: readonly OverviewCarouselItem[];
  pendingIndex: number | null;
  priorityIndex: number;
  selectedId: OverviewSlideId | null;
  userInteracted: boolean;
}

const NARROW_QUERY = '(max-width: 1023px)';
const PANEL_IDS: Readonly<Record<OverviewSlideId, string>> = {
  map: 'world-map-panel',
  summary: 'summary-bar',
  events: 'event-feed-panel',
};

export function createOverviewCarouselPlan({
  showMap, showSummary, showEvents, hasEvents, labels,
}: OverviewCarouselPlanOptions): OverviewCarouselPlan {
  const map = showMap ? { id: 'map' as const, label: labels.map } : null;
  const summary = showSummary ? { id: 'summary' as const, label: labels.summary } : null;
  const events = showEvents ? { id: 'events' as const, label: labels.events } : null;
  let items: OverviewCarouselItem[];
  let priorityIndex = 0;

  if (map && summary && events) {
    items = hasEvents ? [map, events, summary] : [map, summary, events];
    priorityIndex = 1;
  } else if (summary && events) {
    items = hasEvents ? [events, summary] : [summary, events];
  } else if (map && summary) {
    items = [map, summary];
    priorityIndex = 1;
  } else if (map && events) {
    items = [map, events];
    priorityIndex = hasEvents ? 1 : 0;
  } else {
    items = [map, summary, events].filter((item): item is OverviewCarouselItem => item !== null);
  }
  return { items, priorityIndex };
}

export function interpolateCarouselProgress(
  scrollLeft: number,
  snapPositions: readonly number[],
): number {
  if (snapPositions.length <= 1 || scrollLeft <= (snapPositions[0] ?? 0)) return 0;
  const lastIndex = snapPositions.length - 1;
  if (scrollLeft >= snapPositions[lastIndex]!) return lastIndex;
  for (let index = 0; index < lastIndex; index += 1) {
    const start = snapPositions[index]!;
    const end = snapPositions[index + 1]!;
    if (scrollLeft >= start && scrollLeft <= end) {
      return index + (scrollLeft - start) / Math.max(1, end - start);
    }
  }
  return 0;
}

export function carouselDotProgress(index: number, continuousPosition: number): number {
  return Math.max(0, 1 - Math.abs(continuousPosition - index));
}

function slideElements(
  track: HTMLElement,
  items: readonly OverviewCarouselItem[],
): HTMLElement[] {
  return items.flatMap((item) => {
    const element = track.querySelector<HTMLElement>(`#${PANEL_IDS[item.id]}`);
    return element ? [element] : [];
  });
}

function snapLeft(track: HTMLElement, slide: HTMLElement): number {
  return Math.max(0, Math.round(slide.offsetLeft - (track.clientWidth - slide.offsetWidth) / 2));
}

function progressAt(track: HTMLElement, slides: readonly HTMLElement[]): number {
  return interpolateCarouselProgress(track.scrollLeft, slides.map((slide) => snapLeft(track, slide)));
}

function nearestIndex(track: HTMLElement, slides: readonly HTMLElement[]): number {
  const center = track.scrollLeft + track.clientWidth / 2;
  let result = 0;
  let distance = Number.POSITIVE_INFINITY;
  slides.forEach((slide, index) => {
    const candidate = Math.abs(slide.offsetLeft + slide.offsetWidth / 2 - center);
    if (candidate < distance) {
      result = index;
      distance = candidate;
    }
  });
  return result;
}

function useNarrowViewport(mobileAppMode: boolean): boolean {
  const [narrow, setNarrow] = useState(() => mobileAppMode
    || (typeof window !== 'undefined' && window.matchMedia?.(NARROW_QUERY).matches === true));
  useEffect(() => {
    if (mobileAppMode || typeof window === 'undefined' || !window.matchMedia) {
      setNarrow(mobileAppMode);
      return;
    }
    const media = window.matchMedia(NARROW_QUERY);
    const update = (): void => setNarrow(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [mobileAppMode]);
  return narrow;
}

export function useOverviewCarousel({
  enabled, mobileAppMode, plan,
}: UseOverviewCarouselOptions): OverviewCarouselState {
  const trackRef = useRef<HTMLElement>(null);
  const narrow = useNarrowViewport(mobileAppMode);
  const active = enabled && narrow && plan.items.length > 1;
  const [activeIndex, setActiveIndex] = useState(0);
  const [continuousPosition, setContinuousPosition] = useState(0);
  const [status, setStatus] = useState('');
  const runtime = useRef<CarouselRuntime>({
    active: false, activeIndex: 0, items: [], pendingIndex: null,
    priorityIndex: 0, selectedId: null, userInteracted: false,
  });
  runtime.current.active = active;
  runtime.current.items = plan.items;
  runtime.current.priorityIndex = plan.priorityIndex;
  const signature = useMemo(
    () => plan.items.map((item) => `${item.id}:${item.label}`).join('|'),
    [plan.items],
  );

  const scrollTo = useCallback((requestedIndex: number) => {
    const track = trackRef.current;
    const state = runtime.current;
    if (!track || !state.active) return;
    const slides = slideElements(track, state.items);
    if (slides.length === 0) return;
    const index = Math.max(0, Math.min(slides.length - 1, requestedIndex));
    const item = state.items[index];
    const slide = slides[index];
    if (!item || !slide) return;
    state.userInteracted = true;
    state.selectedId = item.id;
    state.pendingIndex = index;
    state.activeIndex = index;
    setActiveIndex(index);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
    if (typeof track.scrollTo === 'function') {
      track.scrollTo({ left: snapLeft(track, slide), behavior: reduced ? 'auto' : 'smooth' });
    } else {
      track.scrollLeft = snapLeft(track, slide);
    }
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    const state = runtime.current;
    if (!track || !active) {
      setStatus('');
      return;
    }
    const slides = slideElements(track, plan.items);
    if (slides.length !== plan.items.length) return;
    const previousSelected = state.selectedId;
    const selectedIndex = previousSelected === null
      ? -1 : plan.items.findIndex((item) => item.id === previousSelected);
    if (selectedIndex < 0) {
      state.selectedId = null;
      state.userInteracted = false;
    }
    slides.forEach((slide, index) => {
      const item = plan.items[index]!;
      slide.style.order = String(index + 1);
      slide.setAttribute('role', 'group');
      slide.setAttribute('aria-roledescription', 'slide');
      slide.setAttribute('aria-label', `${index + 1} / ${slides.length}: ${item.label}`);
    });
    track.setAttribute('aria-roledescription', 'carousel');

    let scrollRaf = 0;
    let layoutRaf = 0;
    let settleTimer = 0;
    let resizeTimer = 0;
    const hasScrollEnd = 'onscrollend' in window;
    const setPosition = (position: number, index = Math.round(position)): void => {
      const bounded = Math.max(0, Math.min(slides.length - 1, index));
      state.activeIndex = bounded;
      setActiveIndex(bounded);
      setContinuousPosition(Math.max(0, Math.min(slides.length - 1, position)));
    };
    const settle = (): void => {
      const index = nearestIndex(track, slides);
      const changed = state.activeIndex !== index;
      state.pendingIndex = null;
      state.activeIndex = index;
      if (state.userInteracted) state.selectedId = plan.items[index]?.id ?? null;
      setPosition(index, index);
      if (state.userInteracted && changed) {
        const item = plan.items[index];
        if (item) setStatus(`${index + 1} / ${slides.length}: ${item.label}`);
      }
    };
    const onScroll = (): void => {
      if (!hasScrollEnd) {
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(settle, 120);
      }
      if (scrollRaf) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = 0;
        const position = progressAt(track, slides);
        setPosition(position, state.pendingIndex ?? Math.round(position));
      });
    };
    const markManual = (): void => {
      state.userInteracted = true;
      state.selectedId ??= plan.items[state.activeIndex]?.id ?? null;
      state.pendingIndex = null;
    };
    const onWheel = (event: WheelEvent): void => {
      if (Math.abs(event.deltaX) > 2 || event.shiftKey) markManual();
    };
    const onClick = (event: MouseEvent): void => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const index = slides.findIndex((slide) => slide.contains(target));
      if (index >= 0 && index !== state.activeIndex) {
        event.preventDefault();
        event.stopPropagation();
        scrollTo(index);
      }
    };
    const recenter = (): void => {
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => {
        const index = state.selectedId === null
          ? plan.priorityIndex : plan.items.findIndex((item) => item.id === state.selectedId);
        const bounded = index < 0 ? plan.priorityIndex : index;
        const slide = slides[bounded];
        if (!slide) return;
        track.scrollLeft = snapLeft(track, slide);
        setPosition(bounded, bounded);
      }, 90);
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(recenter);
    observer?.observe(track);
    slides.forEach((slide) => observer?.observe(slide));
    track.addEventListener('scroll', onScroll, { passive: true });
    track.addEventListener('touchstart', markManual, { passive: true });
    track.addEventListener('pointerdown', markManual, { passive: true });
    track.addEventListener('wheel', onWheel, { passive: true });
    track.addEventListener('click', onClick, true);
    if (hasScrollEnd) track.addEventListener('scrollend', settle, { passive: true });
    window.addEventListener('resize', recenter);

    const initialIndex = selectedIndex >= 0 ? selectedIndex : plan.priorityIndex;
    layoutRaf = requestAnimationFrame(() => {
      layoutRaf = 0;
      const slide = slides[initialIndex];
      if (!slide || state.userInteracted && selectedIndex < 0) return;
      track.scrollLeft = snapLeft(track, slide);
      state.activeIndex = initialIndex;
      state.selectedId = selectedIndex >= 0 ? plan.items[selectedIndex]!.id : null;
      setPosition(initialIndex, initialIndex);
    });

    return () => {
      if (scrollRaf) cancelAnimationFrame(scrollRaf);
      if (layoutRaf) cancelAnimationFrame(layoutRaf);
      window.clearTimeout(settleTimer);
      window.clearTimeout(resizeTimer);
      observer?.disconnect();
      track.removeEventListener('scroll', onScroll);
      track.removeEventListener('touchstart', markManual);
      track.removeEventListener('pointerdown', markManual);
      track.removeEventListener('wheel', onWheel);
      track.removeEventListener('click', onClick, true);
      if (hasScrollEnd) track.removeEventListener('scrollend', settle);
      window.removeEventListener('resize', recenter);
      slides.forEach((slide) => {
        slide.style.removeProperty('order');
        slide.removeAttribute('role');
        slide.removeAttribute('aria-roledescription');
        slide.removeAttribute('aria-label');
      });
      track.removeAttribute('aria-roledescription');
    };
  }, [active, plan.priorityIndex, scrollTo, signature]);

  return { active, activeIndex, continuousPosition, status, trackRef, scrollTo };
}
