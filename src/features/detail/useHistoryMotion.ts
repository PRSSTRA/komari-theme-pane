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
}

interface HistoryMotion<T> {
  readonly drawing: T;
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

export function useHistoryMotion<T extends ChartTarget>(active: boolean, target: T, elements: ChartElements) {
  const controller = useRef<DetailTransitionController>();
  const previous = useRef<T>();
  const latest = useRef(target);
  latest.current = target;
  const isActive = useRef(active);
  isActive.current = active;
  const [frame, setFrame] = useState<HistoryMotion<T>>();
  const rendered = useRef(frame);
  rendered.current = frame;
  const measured = useRef<{ legend: number; plot: number; top: number; card: number; dialog?: number }>();

  useLayoutEffect(() => {
    if (!active) return;
    const motion = new DetailTransitionController();
    controller.current = motion;
    previous.current = undefined;
    elements.legend.current?.style.removeProperty('height');
    elements.card.current?.closest<HTMLElement>('#detail-dialog')?.style.removeProperty('height');
    setFrame(undefined);
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const reduced = (): void => {
      if (media?.matches) {
        motion.cancel();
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
    const measure = () => ({ legend: legend.offsetHeight, plot: plot.offsetHeight || target.height,
      top: plot.offsetTop, card: card.offsetHeight, dialog: panel?.offsetHeight });
    const old = previous.current;
    const from = measured.current;
    previous.current = target;
    if (!old || !from) { measured.current = measure(); return; }
    const current = rendered.current;
    const switching = old.tab !== target.tab || old.hours !== target.hours;
    const hasGeometry = old.height !== target.height || old.expansion !== target.expansion;
    const stateChanged = old.status !== target.status;
    const focusChanged = old.focus !== target.focus;
    if (!switching && !hasGeometry && !stateChanged && !focusChanged && old.legendKey === target.legendKey) return;
    // The outgoing data belongs only to this fade. A fast response waits behind it, never replacing its axes early.
    if (!switching && !focusChanged && current?.fadeOut) return;
    const style = legend.style;
    const savedHeight = style.height;
    style.height = '';
    const toLegend = legend.offsetHeight;
    style.height = savedHeight;
    const fromPlot = current?.height ?? from.plot;
    const fromLegend = from.legend;
    const fromDialog = panel?.offsetHeight ?? from.dialog ?? 0;
    const delta = target.height - fromPlot + toLegend - fromLegend;
    const toDialog = Math.min(Math.floor(window.innerHeight * 0.88), Math.max(0, (panel?.scrollHeight ?? fromDialog) + delta));
    const syncDialog = panel && !mobile && fromDialog > 0 && Math.abs(toDialog - fromDialog) >= 0.75;
    const clear = (): void => {
      style.removeProperty('height');
      if (syncDialog) panel.style.removeProperty('height');
    };
    const fadeOut = switching && target.status === 'loading' && (current?.drawing ?? old).status === 'ready';
    const expanding = !switching && !stateChanged && hasGeometry;
    const settled = old.status === 'loading' && target.status !== 'loading';
    const oldDrawing = current?.drawing.status === 'ready' ? current.drawing : old;
    const fromExpansion = current?.expansion ?? old.expansion;
    const start = (model: T, outgoing = false, reveal = false, entering = false): void => {
      const drawing = outgoing ? oldDrawing : model;
      const fromReveal = outgoing ? current?.reveal ?? 1 : reveal ? 0 : 1;
      const toReveal = outgoing ? 0 : 1;
      const toHeight = model.height;
      const fadeLegend = !expanding && model.tab === 'ping';
      const whisper = elements.status.current?.querySelector<HTMLElement>('.sg-detail-loading-whisper');
      const status = entering && whisper && Number(getComputedStyle(whisper).opacity) > 0.01
        ? { from: whisper.textContent ?? '', to: model.notice } : undefined;
      const update = (value: Pick<DetailTransitionFrame, 'channels' | 'reveal' | 'pingExpandProgress' | 'statusText' | 'statusOpacity' | 'statusTranslateY'>): void => {
        style.height = fromLegend === toLegend ? '' : `${value.channels.legend}px`;
        if (syncDialog) panel.style.height = `${value.channels.dialog}px`;
        setFrame({ drawing, height: value.channels.plot!, expansion: value.pingExpandProgress,
          reveal: value.reveal, statusOpacity: value.statusOpacity, statusTranslateY: value.statusTranslateY,
          statusText: value.statusText, fadingLegend: fadeLegend, fadeOut: outgoing,
          anchorTop: outgoing ? from.top : expanding && !focusChanged ? undefined : from.top + toLegend - fromLegend,
          anchorHeight: outgoing ? fromPlot : expanding && !focusChanged ? undefined : toHeight,
          minimumHeight: from.card + Math.max(0, toHeight - fromPlot + toLegend - fromLegend), chevron: expanding });
      };
      const request = { fromReveal, toReveal, fromPingExpand: fromExpansion,
        toPingExpand: outgoing ? fromExpansion : model.expansion, status,
        channels: { plot: { from: fromPlot, to: toHeight }, legend: { from: fromLegend, to: toLegend },
          dialog: { from: fromDialog, to: toDialog } },
        onFrame: update, onCancel: () => { if (isActive.current) clear(); }, onComplete: () => {
          clear();
          measured.current = { ...measure(), plot: latest.current.height };
          if (outgoing && latest.current.status !== 'loading') start(latest.current, false, true, true);
          else setFrame(undefined);
        } };
      motion.cancel();
      if (entering || outgoing) motion.fadeState(outgoing ? 'loading' : 'ready', request);
      else if (expanding) motion.setPingExpanded(model.expansion > 0, request);
      else if (old.hours !== model.hours) motion.switchRange(model.hours, request);
      else motion.switchTab(model.tab, request);
      if (motion.running) update({ channels: { plot: fromPlot, legend: fromLegend, dialog: fromDialog },
        reveal: fromReveal, pingExpandProgress: fromExpansion, statusText: status?.from, statusOpacity: status ? 1 : undefined });
    };
    if (switching || hasGeometry || settled || focusChanged) start(target, fadeOut, settled || switching && !fadeOut || focusChanged, settled);
    else measured.current = measure();
  }, [active, target.tab, target.hours, target.height, target.expansion, target.focus, target.status, target.legendKey]);

  return frame;
}
