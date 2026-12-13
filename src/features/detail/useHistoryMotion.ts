import type { RefObject } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { DetailTransitionController, type DetailTransitionFrame } from '../../canvas/detail-transitions';
import type { DetailTab, HistoryHours } from '../../core/types';

interface ChartTarget {
  readonly tab: DetailTab;
  readonly hours: HistoryHours;
  readonly status: 'loading' | 'ready' | 'error';
  readonly focus: number;
  readonly notice: string;
  readonly height: number;
  readonly expansion: number;
  readonly legendKey: unknown;
  readonly valid: boolean;
}

interface HistoryMotion<T> {
  readonly drawing?: T;
  readonly height: number;
  readonly expansion: number;
  readonly reveal: number;
  readonly statusOpacity?: number;
  readonly statusTranslateY?: number;
  readonly statusText?: string;
  readonly fadeOut: boolean;
  readonly fadingLegend: boolean;
  readonly anchorTop?: number;
  readonly anchorHeight?: number;
  readonly minimumHeight?: number;
  readonly chevron: boolean;
}

type ChartElements = {
  readonly plot: RefObject<HTMLDivElement>;
  readonly legend: RefObject<HTMLDivElement>;
  readonly card: RefObject<HTMLDivElement>;
  readonly status: RefObject<HTMLSpanElement>;
};

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function historyWhisperOpacity(whisper: HTMLSpanElement | null): number {
  return whisper ? Number(getComputedStyle(whisper).opacity) : 0;
}

export function useHistoryMotion<T extends ChartTarget>(active: boolean, target: T, elements: ChartElements) {
  const controller = useRef<DetailTransitionController>();
  const previous = useRef<T>();
  const isActive = useRef(active);
  isActive.current = active;
  const [frame, setFrame] = useState<HistoryMotion<T>>();
  const measured = useRef<{ legend: number; plot: number; top: number; card: number; dialog?: number }>();

  useLayoutEffect(() => {
    if (!active) return;
    const motion = new DetailTransitionController();
    controller.current = motion;
    previous.current = undefined;
    elements.legend.current?.style.removeProperty('height');
    elements.card.current?.closest<HTMLElement>('#detail-dialog')?.style.removeProperty('height');
    setFrame(undefined);
    const media = window.matchMedia?.(REDUCED_MOTION_QUERY);
    const reduced = (): void => {
      if (media?.matches) {
        motion.cancel();
        elements.legend.current?.style.removeProperty('height');
        setFrame(undefined);
      }
    };
    media?.addEventListener('change', reduced);
    return () => {
      motion.dispose();
      controller.current = undefined;
      media?.removeEventListener('change', reduced);
    };
  }, [active]);

  useLayoutEffect(() => {
    if (!active) return;
    const motion = controller.current;
    const plot = elements.plot.current;
    const legend = elements.legend.current;
    const card = elements.card.current;
    if (!motion || !plot || !legend || !card) return;
    const panel = card.closest<HTMLElement>('#detail-dialog');
    const mobile = card.closest<HTMLElement>('#sg-stage')?.dataset.mobileApp === 'true';
    const measure = (fallbackHeight = target.height) => ({ legend: legend.offsetHeight, plot: plot.offsetHeight || fallbackHeight,
      top: plot.offsetTop, card: card.offsetHeight, dialog: panel?.offsetHeight });
    const old = previous.current;
    const from = measured.current;
    // Keep the outgoing DOM intact until the fade commits its handoff.
    if (frame?.fadeOut) return;
    previous.current = target;
    if (!old || !from) { measured.current = measure(); return; }
    if (window.matchMedia?.(REDUCED_MOTION_QUERY).matches) {
      motion.cancel();
      measured.current = measure();
      setFrame(undefined);
      return;
    }
    if (frame && !frame.drawing && target.tab === 'ping' && target.status === 'loading') return;
    const switching = old.tab !== target.tab || old.hours !== target.hours;
    const hasGeometry = old.height !== target.height || old.expansion !== target.expansion;
    const stateChanged = old.status !== target.status;
    const focusChanged = old.focus !== target.focus;
    const settled = stateChanged && old.status === 'loading';
    if (!switching && !hasGeometry && !settled && !focusChanged) {
      if (!frame || stateChanged || old.legendKey !== target.legendKey) measured.current = measure();
      return;
    }
    const fromPlot = frame?.height ?? from.plot;
    const fromDialog = (frame ? panel?.offsetHeight : from.dialog) ?? 0;
    const oldDrawing = frame?.drawing ?? old;
    const fadeOut = switching && target.status === 'loading' && oldDrawing.valid;
    const reserve = fadeOut && oldDrawing.tab === 'ping' && target.tab === 'ping';
    const clear = (): void => {
      legend.style.removeProperty('height');
      panel?.style.removeProperty('height');
    };
    motion.cancel();
    // Measure the committed incoming legend with the target plot and no previous height locks.
    const plotHeight = plot.style.height;
    clear();
    plot.style.height = `${target.height}px`;
    const to = fadeOut ? from : measure();
    plot.style.height = plotHeight;
    const toDialog = to.dialog ?? fromDialog;
    const syncDialog = panel && !mobile && fromDialog > 0 && Math.abs(toDialog - fromDialog) >= 0.75;
    const expanding = !switching && !stateChanged && hasGeometry;
    const fromExpansion = frame?.expansion ?? old.expansion;
    const drawing = fadeOut ? oldDrawing : target;
    const fromReveal = fadeOut ? frame?.reveal ?? 1 : settled || switching || focusChanged ? 0 : 1;
    const toReveal = fadeOut ? 0 : 1;
    const toHeight = fadeOut ? fromPlot : target.height;
    const fadeLegend = !expanding && drawing.tab === 'ping';
    const whisper = elements.status.current;
    const status = settled && whisper && historyWhisperOpacity(whisper) > 0.01
      ? { from: whisper.textContent ?? '', to: target.notice } : undefined;
    const update = (value: Pick<DetailTransitionFrame, 'channels' | 'reveal' | 'pingExpandProgress' | 'statusText' | 'statusOpacity' | 'statusTranslateY'>): void => {
      legend.style.height = from.legend === to.legend ? '' : `${value.channels.legend}px`;
      if (syncDialog) panel.style.height = `${value.channels.dialog}px`;
      setFrame({ drawing, height: value.channels.plot!, expansion: value.pingExpandProgress,
        reveal: value.reveal, statusOpacity: value.statusOpacity, statusTranslateY: value.statusTranslateY,
        statusText: value.statusText, fadingLegend: fadeLegend, fadeOut,
        anchorTop: fadeOut ? from.top : expanding && !focusChanged ? undefined : to.top,
        anchorHeight: fadeOut || !expanding || focusChanged ? toHeight : undefined,
        minimumHeight: Math.max(from.card, to.card), chevron: expanding });
    };
    const request = { fromReveal, toReveal, fromPingExpand: fromExpansion,
      toPingExpand: fadeOut ? fromExpansion : target.expansion, status,
      channels: { plot: { from: fromPlot, to: toHeight }, legend: { from: from.legend, to: to.legend },
        dialog: { from: fromDialog, to: toDialog } },
      onFrame: update, onCancel: () => { if (isActive.current) clear(); }, onComplete: () => {
        clear();
        if (reserve) {
          // Drop the old drawing, keeping only its measured layout until the current request settles.
          const held = measure(fromPlot);
          measured.current = held;
          legend.style.height = `${held.legend}px`;
          setFrame({ height: held.plot, expansion: target.expansion, reveal: 1, fadeOut: false,
            fadingLegend: false, chevron: false });
        } else {
          measured.current = fadeOut ? { ...from, plot: fromPlot, dialog: fromDialog } : to;
          setFrame(undefined);
        }
      } };
    if (fadeOut) previous.current = { ...target, height: fromPlot };
    if (settled || fadeOut) motion.fadeState(fadeOut ? 'loading' : 'ready', request);
    else if (expanding) motion.setPingExpanded(target.expansion > 0, request);
    else if (old.hours !== target.hours) motion.switchRange(target.hours, request);
    else motion.switchTab(target.tab, request);
    if (motion.running) update({ channels: { plot: fromPlot, legend: from.legend, dialog: fromDialog },
      reveal: fromReveal, pingExpandProgress: fromExpansion, statusText: status?.from, statusOpacity: status ? 1 : undefined });
  }, [active, target.tab, target.hours, target.height, target.expansion, target.focus, target.status, target.legendKey, frame?.fadeOut]);

  return frame;
}
