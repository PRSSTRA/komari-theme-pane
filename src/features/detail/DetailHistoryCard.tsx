import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { LOADING_INDICATOR_DELAY_MS } from '../../canvas/loading-controller';
import { detailColumnAtX, detailPlotHeight, drawDetailSlats, type DetailSlatsMeta } from '../../canvas/detail-load-ping';
import type { LoadHistory, LoadHistorySample, PingHistory, PingSeriesSample } from '../../core/history';
import { bilingual } from '../../core/i18n';
import type { DetailTab, HistoryHours, LangCode, NormalizedNode, ResolvedTheme } from '../../core/types';
import { DetailHistoryLegend, DetailHistoryToolbar, DetailPingExpand, PING_SWATCHES } from './DetailHistoryChrome';
import { buildLoadReadout, buildPingReadout, type HistoryReadout } from './detailReadout';
import { useHistoryMotion } from './useHistoryMotion';

export type DetailHistoryStatus = 'loading' | 'ready' | 'error';

export interface DetailHistoryCardProps {
  readonly active: boolean;
  readonly node: NormalizedNode;
  readonly tab: DetailTab;
  readonly hours: HistoryHours;
  readonly hasPing: boolean;
  readonly status: DetailHistoryStatus;
  readonly history?: LoadHistory | PingHistory;
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly onTabChange: (tab: DetailTab) => void;
  readonly onHoursChange: (hours: HistoryHours) => void;
}

type HistoryLayer = { readonly tab: DetailTab; readonly focus: number; readonly status: DetailHistoryStatus; readonly history?: LoadHistory | PingHistory; readonly expansion: number; readonly height: number };
interface SampleView { readonly load?: LoadHistorySample; readonly ping?: readonly PingSeriesSample[] }
interface HistoryRenderModel extends DetailHistoryCardProps {
  readonly expanded: boolean;
  readonly focus: number;
  readonly hoverColumn: number;
  readonly layer: HistoryLayer;
  readonly motion: { readonly reveal: number; readonly expansion: number; readonly height: number; readonly anchorTop?: number; readonly anchorHeight?: number; readonly minimumHeight?: number };
}
interface HoverTip { readonly anchor: number; readonly top: number; readonly width: number; readonly readout: HistoryReadout }
interface AxisTick { readonly label: string; readonly top: number; readonly swatch?: string; readonly opacity?: number; readonly inset?: boolean }
interface HistoryAxis {
  readonly signature: string;
  readonly x: readonly { readonly label: string; readonly left: number }[];
  readonly y: readonly AxisTick[];
  readonly xTop: number;
}

function isLoadHistory(value: LoadHistory | PingHistory): value is LoadHistory {
  return 'empty' in value;
}
function columnsFor(width: number): number {
  const columns = Math.max(24, Math.round(width / 8));
  const pitch = width / columns;
  return Math.max(16, columns - Math.min(7, Math.max(6, Math.ceil(50 / pitch))));
}
function relativeTimeLabels(history: LoadHistory | PingHistory): string[] {
  const duration = history.endTime - history.startTime;
  return Array.from({ length: 6 }, (_, index) => {
    if (index === 5) return 'Now';
    const minutes = Math.round(duration * (5 - index) / (5 * 60_000));
    return minutes < 60 ? `-${minutes}m` : `-${Math.round(minutes / 60)}h`;
  });
}
function buildAxis(meta: DetailSlatsMeta, history: LoadHistory | PingHistory, plotTop: number, width: number, focus: number): HistoryAxis {
  const y: AxisTick[] = [];
  if (meta.mode === 'load') {
    meta.trackBounds.forEach((track, index) => {
      const swatch = index === 0 ? 'var(--sg-series-cpu)' : 'var(--sg-series-ram)';
      y.push(
        { label: '0', top: track.bottomY - plotTop, opacity: 0.72 },
        { label: '50', top: (track.topY + track.bottomY) / 2 - plotTop },
        { label: '100%', top: track.topY - plotTop, swatch },
      );
    });
  } else if (meta.trackBounds.length === 1) {
    const { alpha } = meta.trackBounds[0]!;
    for (const ratio of [0, 0.25, 0.5, 0.75, 1]) {
      y.push({
        label: ratio === 1 ? `${Math.round(meta.maxY)}ms` : String(Math.round(meta.maxY * ratio)),
        top: meta.gridTopY + (meta.gridBottomY - meta.gridTopY) * (1 - ratio) - plotTop,
        swatch: ratio === 1 ? PING_SWATCHES[Math.max(0, focus) % PING_SWATCHES.length] : undefined,
        opacity: ratio === 0 ? alpha * 0.72 : alpha,
      });
    }
  } else {
    meta.trackBounds.forEach((track, index) => {
      if (track.alpha <= 0.02) return;
      y.push(
        { label: `${Math.round(meta.maxY)}ms`, top: track.topY - plotTop + 1, swatch: PING_SWATCHES[index % PING_SWATCHES.length], opacity: track.alpha, inset: true },
        { label: '0', top: track.bottomY - plotTop - 9.5, opacity: track.alpha * 0.72, inset: true },
      );
    });
  }
  const labels = relativeTimeLabels(history);
  const guideEnd = meta.originX + meta.plotColumns * meta.pitchX + 1.5;
  const right = Math.max(54, Math.min(width - 14, guideEnd));
  const x = labels.map((label, index) => ({ label, left: 14 + index / (labels.length - 1) * (right - 14) }));
  const xTop = meta.gridBottomY - plotTop + 9;
  const signature = [
    right, xTop, ...labels,
    ...y.flatMap(({ label, top, swatch, opacity, inset }) => [label, top, swatch, opacity, inset]),
  ].join(':');
  return { signature, x, y, xTop };
}

export function DetailHistoryCard(props: DetailHistoryCardProps) {
  const { active, node, tab, hours, hasPing, status, history, lang, onTabChange, onHoursChange } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const legendRef = useRef<HTMLDivElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const metaRef = useRef<DetailSlatsMeta | null>(null);
  const sampleRef = useRef<SampleView>({});
  const scheduleRef = useRef<(() => void) | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [focus, setFocus] = useState(-1);
  const [hoverColumn, setHoverColumn] = useState(-1);
  const [tip, setTip] = useState<HoverTip | null>(null);
  const [axis, setAxis] = useState<HistoryAxis | null>(null);
  const lastPingCount = useRef(0);
  const ping = history && !isLoadHistory(history) ? history : undefined;
  const pingSeries = ping?.series ?? [];
  const emptyPing = tab === 'ping' && !pingSeries.some(({ latest }) => latest !== null);
  if (tab === 'ping' && !emptyPing) lastPingCount.current = pingSeries.length;
  const pingCount = tab === 'ping' && status === 'loading' ? lastPingCount.current
    : emptyPing ? 0 : pingSeries.length;
  const plotHeight = detailPlotHeight(tab, pingCount, expanded, focus >= 0);
  const empty = status === 'ready'
    && (history === undefined || (isLoadHistory(history) ? history.empty : emptyPing));
  const statusText = status === 'error' ? bilingual(lang, '读取记录失败', 'Could not load records')
    : empty ? bilingual(lang, '暂无历史记录', 'No history records') : '';
  const layer = { tab, hours, status, history, focus, height: plotHeight, notice: statusText,
    expansion: expanded && focus < 0 ? 1 : 0, legendKey: tab === 'ping' ? ping : null };
  const motionFrame = useHistoryMotion(active, layer, { plot: plotRef, card: hostRef, legend: legendRef, status: statusRef });
  const motion = motionFrame ?? { height: plotHeight, expansion: layer.expansion, reveal: 1 };
  const drawing = motionFrame?.drawing ?? layer;
  const model = { ...props, expanded, focus, hoverColumn, motion, layer: drawing };
  const modelRef = useRef<HistoryRenderModel>(model);
  modelRef.current = model;

  useEffect(() => {
    if (!active) return;
    setExpanded(false);
    setFocus(-1);
    setHoverColumn(-1);
    setTip(null);
    setAxis(null);
  }, [active, node.uuid]);


  useEffect(() => {
    if (tab === 'load') {
      setExpanded(false);
      setFocus(-1);
      lastPingCount.current = 0;
    } else if (focus >= pingSeries.length) setFocus(-1);
    setHoverColumn(-1);
    setTip(null);
  }, [tab, pingSeries.length]);

  useLayoutEffect(() => {
    const element = tipRef.current;
    if (!tip || !element) return;
    const width = element.offsetWidth || 160;
    const preferred = tip.anchor > tip.width * 0.56 ? tip.anchor - width - 6 : tip.anchor + 6;
    element.style.left = `${Math.round(Math.max(8, Math.min(tip.width - width - 8, preferred)))}px`;
  }, [tip]);
  useEffect(() => {
    if (!active) return;
    const host = hostRef.current;
    const canvas = canvasRef.current;
    const plot = plotRef.current;
    if (!host || !canvas || !plot) return;
    let frame = 0;
    const draw = (): void => {
      frame = 0;
      const model = modelRef.current;
      const width = host.offsetWidth || 320;
      const layer = model.layer;
      const plotHeight = model.motion.height;
      const plotTop = plot.offsetTop;
      const visibleHeight = host.offsetHeight || plotTop + plotHeight;
      const height = Math.max(visibleHeight, model.motion.minimumHeight ?? 0) + 1;
      const dpr = Math.min(Math.max(globalThis.devicePixelRatio || 1, 1), 2);
      const pixelWidth = Math.round(width * dpr);
      const pixelHeight = Math.round(height * dpr);
      if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
      if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = columnsFor(width);
      const geometry = { width, height, visibleHeight, plotTop, plotHeight,
        layoutPlotTop: model.motion.anchorTop, layoutPlotHeight: model.motion.anchorHeight,
        theme: model.theme, reveal: model.motion.reveal, hoverColumn: model.hoverColumn };
      const dormant = layer.status !== 'ready';
      let meta: DetailSlatsMeta | null;
      if (layer.tab === 'load') {
        const load = layer.history && isLoadHistory(layer.history) ? layer.history : undefined;
        const sample = load?.sample(count, model.node.ramTotal * 1024 ** 3);
        sampleRef.current = { load: sample };
        meta = dormant || !sample
          ? drawDetailSlats(context, { ...geometry, mode: 'load', dormant: true, sample })
          : drawDetailSlats(context, { ...geometry, mode: 'load', dormant: false, sample });
      } else {
        const currentPing = layer.history && !isLoadHistory(layer.history) ? layer.history : undefined;
        const knownPing = currentPing?.series.some(({ latest }) => latest !== null) ? currentPing : undefined;
        const series = !dormant && knownPing ? knownPing.sample(count).series : [];
        sampleRef.current = { ping: series };
        meta = drawDetailSlats(context, {
          ...geometry, mode: 'ping', dormant: dormant || !knownPing, series, expanded: model.expanded,
          expansionProgress: model.motion.expansion, focusIndex: layer.focus,
        });
      }
      metaRef.current = meta;
      const nextAxis = meta && layer.history
        ? buildAxis(meta, layer.history, plotTop, width, layer.focus) : null;
      setAxis((current) => current?.signature === nextAxis?.signature ? current : nextAxis);
    };
    const schedule = (): void => { if (!frame) frame = requestAnimationFrame(draw); };
    scheduleRef.current = schedule;
    const move = (event: MouseEvent): void => {
      const meta = metaRef.current;
      const rect = canvas.getBoundingClientRect();
      if (!meta || rect.width < 1 || rect.height < 1) return;
      const x = (event.clientX - rect.left) * canvas.clientWidth / rect.width;
      const y = (event.clientY - rect.top) * canvas.clientHeight / rect.height;
      const column = y >= meta.gridTopY - 8 && y <= meta.gridBottomY + 8
        ? detailColumnAtX(x, meta.pitchX, meta.plotColumns) : -1;
      setHoverColumn(column);
      if (column < 0 || !modelRef.current.layer.history) { setTip(null); return; }
      const sample = sampleRef.current;
      const model = modelRef.current;
      const position = {
        column, plotColumns: meta.plotColumns,
        historyStart: model.layer.history?.startTime ?? 0, historyEnd: model.layer.history?.endTime ?? 0,
      };
      const readout = sample.load ? buildLoadReadout(sample.load, position) : buildPingReadout({
        ...position,
        series: sample.ping ?? [],
        trackBounds: meta.trackBounds,
        focus: model.layer.focus,
        lang: model.lang,
      });
      setTip({ anchor: meta.originX + (column + 0.5) * meta.pitchX, width: canvas.clientWidth,
        top: Math.max(4, Math.round(meta.gridTopY - plot.offsetTop - 2)), readout });
    };
    const leave = (): void => { setHoverColumn(-1); setTip(null); };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(host);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseleave', leave);
    schedule();
    return () => {
      observer?.disconnect();
      canvas.removeEventListener('mousemove', move);
      canvas.removeEventListener('mouseleave', leave);
      if (frame) cancelAnimationFrame(frame);
      scheduleRef.current = null;
      metaRef.current = null;
      sampleRef.current = {};
    };
  }, [active, node.uuid]);

  useEffect(() => { if (active) scheduleRef.current?.(); });

  const selectTab = (next: DetailTab): void => {
    if (!active || next === tab) return;
    onTabChange(next);
  };
  const selectHours = (next: HistoryHours): void => {
    if (!active || next === hours) return;
    setFocus(-1);
    setHoverColumn(-1);
    setTip(null);
    onHoursChange(next);
  };
  const toggleExpanded = (): void => {
    const next = focus >= 0 || !expanded;
    if (!active) return;
    if (focus >= 0) setFocus(-1);
    setExpanded(next);
    setHoverColumn(-1);
    setTip(null);
  };
  const loading = status === 'loading';
  const whisper = bilingual(lang, tab === 'ping' ? '正在读取 Ping 延迟…' : '正在读取负载历史…',
    tab === 'ping' ? 'Loading ping records…' : 'Loading load history…');
  const existingWhisper = loading ? null : statusRef.current?.querySelector('.sg-detail-loading-whisper');
  const displayWhisper = loading || motionFrame?.statusText === whisper || !motionFrame && existingWhisper != null
    && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    && Number(getComputedStyle(existingWhisper).opacity) > 0.01;
  const legendHistory = motionFrame?.fadeOut && drawing.tab === 'ping' ? drawing.history : history;
  const legendSeries = legendHistory && !isLoadHistory(legendHistory) ? legendHistory.series : pingSeries;

  return (
    <div ref={hostRef} id="detail-chart-card" class="km-load-chart glass-panel relative mt-4 overflow-hidden rounded-lg">
      <canvas ref={canvasRef} id="detail-slats-canvas" class="absolute top-0 left-0 block cursor-crosshair" aria-hidden="true" />
      <div class="relative z-10 px-4 pt-3.5 pb-0.5">
        <DetailHistoryToolbar hasPing={hasPing} tab={tab} hours={hours} lang={lang} onTabChange={selectTab} onHoursChange={selectHours} />
        <div ref={legendRef} id="detail-legend-slot" class="sg-detail-legend-slot" inert={motionFrame?.fadeOut}
          style={{ opacity: motionFrame?.fadingLegend ? motion.reveal : undefined }}>
          <DetailHistoryLegend node={node} tab={drawing.tab} series={legendSeries} focus={drawing.focus} lang={lang}
            onFocus={(next) => { if (active) { setFocus(next); setHoverColumn(-1); setTip(null); } }} />
        </div>
      </div>
      <div ref={plotRef} id="detail-plot-area" class="pointer-events-none relative z-10 w-full" style={{ height: motion.height }}>
        <span ref={statusRef} id="detail-history-status" class="pointer-events-none absolute inset-0 z-10 grid place-items-center pb-7 text-xs text-muted-foreground empty:hidden" role="status"
          style={{ opacity: motionFrame?.statusOpacity, transform: motionFrame?.statusTranslateY === undefined ? undefined : `translateY(${motionFrame.statusTranslateY}px)` }}>
          {displayWhisper ? <span class="sg-detail-loading-whisper" style={`--sg-loading-delay:${LOADING_INDICATOR_DELAY_MS}ms;animation-play-state:${active && loading ? 'running' : 'paused'}`}>
            <span aria-hidden="true" class="sg-skel-dot h-[6px] w-[6px] shrink-0" /><span>{whisper}</span>
          </span> : motionFrame?.statusText ?? statusText}
        </span>
        <div id="detail-yticks" data-axis="value" class="absolute inset-0">{axis?.y.map((tick, index) => (
          <span key={index} class={`absolute right-3.5 text-right mono-num leading-none ${tick.inset ? 'text-[9px]' : '-translate-y-1/2 text-[9.5px]'} ${tick.swatch ? 'inline-flex items-center justify-end gap-1 text-(--sg-tick-fg)' : 'text-(--sg-subtle-fg)'}`} style={{ top: tick.top, opacity: (tick.opacity ?? 1) * motion.reveal, textShadow: 'var(--sg-tick-shadow)' }}>
            {tick.swatch && <span aria-hidden="true" class="h-[8px] w-[2px] shrink-0 rounded-full opacity-85" style={{ background: tick.swatch }} />}
            {tick.swatch ? <span>{tick.label}</span> : tick.label}
          </span>
        ))}</div>
        <div id="detail-xticks" data-axis="time" class="absolute inset-0">{axis?.x.map((tick, index) => <span key={index} class="absolute mono-num text-[9.5px] leading-none text-(--sg-subtle-fg)" style={{ left: tick.left, top: axis.xTop, opacity: motion.reveal, transform: `translateX(${index === 0 ? '0%' : index === axis.x.length - 1 ? '-100%' : '-50%'})`, textShadow: 'var(--sg-tick-shadow)' }}>{tick.label}</span>)}</div>
        <DetailPingExpand count={tab === 'ping' ? pingCount : 0} expanded={expanded && focus < 0} lang={lang} onClick={toggleExpanded}
          chevron={motionFrame?.chevron ? motion.expansion : undefined}
          reveal={motionFrame?.fadingLegend ? motion.reveal : undefined} inert={motionFrame?.fadeOut} />
        <div ref={tipRef} id="detail-slats-tip" class={`bg-popover pointer-events-none absolute z-20 max-w-[calc(100%-16px)] flex-wrap items-center gap-y-0.5 rounded-sm px-2 py-1 mono-num text-[10px] ${tip ? 'inline-flex' : 'hidden'}`} style={{ top: tip?.top }}>{tip && <>
          <span style={{ color: 'var(--sg-subtle-fg)' }}>{tip.readout.time}</span><span class="mx-1.5 opacity-40">|</span>
          {tip.readout.items.map(({ label, value, loss, range, swatch, timedOut }, index) => <Fragment key={index}>
            {index > 0 && <span class="mx-1 opacity-40">·</span>}
            <span class="inline-flex items-center gap-1">
              <span class="inline-block h-[6px] w-[6px] rounded-[1.5px]" aria-hidden="true" style={{ background: swatch }} />
              <span style={{ color: 'var(--muted-foreground)' }}>{label}</span>{' '}
              <strong style={{ color: timedOut ? swatch : undefined }}>{value}</strong>
              {loss && <> <span style={{ color: 'var(--sg-danger)' }}>{loss}</span></>}
              {range && <> <span style={{ color: 'var(--sg-subtle-fg)' }}>{range}</span></>}
            </span>
          </Fragment>)}
        </>}</div>
      </div>
    </div>
  );
}

export default DetailHistoryCard;
