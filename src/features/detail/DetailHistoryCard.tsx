import { useEffect, useRef, useState } from 'preact/hooks';
import { createEmbeddedLoader } from '../../canvas/loading-controller';
import { detailColumnAtX, detailPlotHeight, drawDetailSlats, type DetailSlatsMeta } from '../../canvas/detail-load-ping';
import { DetailTransitionController } from '../../canvas/detail-transitions';
import type { HistoryBuckets, LoadHistory, LoadHistorySample, PingHistory, PingSeriesSample } from '../../core/history';
import { bilingual } from '../../core/i18n';
import type { DetailTab, HistoryHours, LangCode, LoadingEffect, NormalizedNode, ResolvedTheme } from '../../core/types';
import { DetailHistoryLegend, DetailHistoryToolbar, DetailPingExpand, PING_SWATCHES } from './DetailHistoryChrome';
import { buildPingReadout } from './detailReadout';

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
  readonly loadingEffect?: LoadingEffect;
  readonly onTabChange: (tab: DetailTab) => void;
  readonly onHoursChange: (hours: HistoryHours) => void;
}

interface MotionState { readonly reveal: number; readonly expansion: number }
interface SampleView { readonly load?: LoadHistorySample; readonly ping?: readonly PingSeriesSample[] }
interface HistoryRenderModel extends DetailHistoryCardProps {
  readonly expanded: boolean;
  readonly focus: number;
  readonly hoverColumn: number;
  readonly motion: MotionState;
  readonly pingCount: number;
}
interface HoverTip { readonly left: number; readonly top: number; readonly text: string }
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
function bucketIndex(buckets: HistoryBuckets, column: number): number {
  return buckets.columns?.[column] ?? column;
}
function bucketTime(buckets: HistoryBuckets, index: number, lang: LangCode): string {
  const at = buckets.starts[index];
  if (at === undefined) return '—';
  return new Date(at).toLocaleTimeString(lang === 'zh-CN' ? 'zh-CN' : 'en', { hour: '2-digit', minute: '2-digit' });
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
  const { active, node, tab, hours, hasPing, status, history, lang, loadingEffect, onTabChange, onHoursChange } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loaderRef = useRef<HTMLDivElement>(null);
  const metaRef = useRef<DetailSlatsMeta | null>(null);
  const sampleRef = useRef<SampleView>({});
  const scheduleRef = useRef<(() => void) | null>(null);
  const transitionRef = useRef<DetailTransitionController | null>(null);
  const statusRef = useRef<DetailHistoryStatus>(status);
  const [expanded, setExpanded] = useState(false);
  const [focus, setFocus] = useState(-1);
  const [hoverColumn, setHoverColumn] = useState(-1);
  const [tip, setTip] = useState<HoverTip | null>(null);
  const [motion, setMotion] = useState<MotionState>({ reveal: 1, expansion: 0 });
  const [axis, setAxis] = useState<HistoryAxis | null>(null);
  const ping = history && !isLoadHistory(history) ? history : undefined;
  const pingSeries = ping?.series ?? [];
  const plotHeight = detailPlotHeight(tab, pingSeries.length, expanded, focus >= 0);
  const modelRef = useRef<HistoryRenderModel>({
    ...props, expanded, focus, hoverColumn, motion, pingCount: pingSeries.length,
  });
  if (active && !transitionRef.current) transitionRef.current = new DetailTransitionController();
  modelRef.current = {
    ...props, expanded, focus, hoverColumn, motion, pingCount: pingSeries.length,
  };

  useEffect(() => {
    if (!active) {
      transitionRef.current?.dispose();
      transitionRef.current = null;
      statusRef.current = status;
      return;
    }
    setExpanded(false);
    setFocus(-1);
    setHoverColumn(-1);
    setTip(null);
    setMotion({ reveal: 1, expansion: 0 });
    setAxis(null);
  }, [active, node.uuid]);

  useEffect(() => {
    if (!active) return;
    const host = loaderRef.current;
    if (!host) return;
    const loader = createEmbeddedLoader(host, { effect: loadingEffect });
    if (status === 'loading') loader.start();
    else loader.stop();
    return () => loader.destroy();
  }, [active, loadingEffect, status]);

  useEffect(() => {
    if (!active || statusRef.current === status) return;
    statusRef.current = status;
    transitionRef.current?.fadeState(status === 'ready' ? 'ready' : 'loading', {
      fromReveal: status === 'ready' ? 0 : motion.reveal,
      toReveal: status === 'ready' ? 1 : 0.2,
      onFrame: (frame) => setMotion((current) => ({ ...current, reveal: frame.reveal })),
    });
  }, [active, status]);

  useEffect(() => {
    if (tab === 'load') {
      setExpanded(false);
      setFocus(-1);
      setMotion((current) => ({ ...current, expansion: 0 }));
    } else if (focus >= pingSeries.length) setFocus(-1);
    setHoverColumn(-1);
    setTip(null);
  }, [tab, pingSeries.length]);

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
      const plotHeight = detailPlotHeight(model.tab, model.pingCount, model.expanded, model.focus >= 0);
      const plotTop = plot.offsetTop;
      const visibleHeight = host.offsetHeight || plotTop + plotHeight;
      const height = visibleHeight + 1;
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
      const geometry = { width, height, visibleHeight, plotTop, plotHeight, theme: model.theme, reveal: model.motion.reveal, hoverColumn: model.hoverColumn };
      const dormant = model.status !== 'ready';
      let meta: DetailSlatsMeta | null;
      if (model.tab === 'load') {
        const load = model.history && isLoadHistory(model.history) ? model.history : undefined;
        const sample = load?.sample(count, model.node.ramTotal * 1024 ** 3);
        sampleRef.current = { load: sample };
        meta = dormant || !sample
          ? drawDetailSlats(context, { ...geometry, mode: 'load', dormant: true, sample })
          : drawDetailSlats(context, { ...geometry, mode: 'load', dormant: false, sample });
      } else {
        const currentPing = model.history && !isLoadHistory(model.history) ? model.history : undefined;
        const series = currentPing?.sample(count).series ?? [];
        sampleRef.current = { ping: series };
        meta = drawDetailSlats(context, {
          ...geometry, mode: 'ping', dormant, series, expanded: model.expanded,
          expansionProgress: model.motion.expansion, focusIndex: model.focus,
        });
      }
      metaRef.current = meta;
      const nextAxis = meta && model.history
        ? buildAxis(meta, model.history, plotTop, width, model.focus) : null;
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
      if (column < 0) { setTip(null); return; }
      const sample = sampleRef.current;
      const items: string[] = [];
      let time = '—';
      if (sample.load) {
        const index = bucketIndex(sample.load.buckets, column);
        time = bucketTime(sample.load.buckets, index, modelRef.current.lang);
        items.push(`CPU ${sample.load.cpu[index]?.toFixed(1) ?? '—'}%`, `RAM ${sample.load.ram[index]?.toFixed(1) ?? '—'}%`);
      } else {
        const model = modelRef.current;
        const readout = buildPingReadout({
          series: sample.ping ?? [],
          trackBounds: meta.trackBounds,
          column,
          plotColumns: meta.plotColumns,
          focus: model.focus,
          historyStart: model.history?.startTime ?? 0,
          historyEnd: model.history?.endTime ?? 0,
          lang: model.lang,
        });
        time = readout.time;
        items.push(...readout.items);
      }
      setTip({ left: Math.max(8, Math.min(canvas.clientWidth - 190, x + 8)), top: Math.max(4, meta.gridTopY - plot.offsetTop - 2), text: `${time} | ${items.join(' · ')}` });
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
  useEffect(() => () => transitionRef.current?.dispose(), []);

  const selectTab = (next: DetailTab): void => {
    if (next === tab) return;
    transitionRef.current?.switchTab(next, {
      fromReveal: 0.35, toReveal: 1,
      onFrame: (frame) => setMotion((current) => ({ ...current, reveal: frame.reveal })),
    });
    onTabChange(next);
  };
  const selectHours = (next: HistoryHours): void => {
    if (next === hours) return;
    setFocus(-1);
    transitionRef.current?.switchRange(next, {
      fromReveal: 0.35, toReveal: 1,
      onFrame: (frame) => setMotion((current) => ({ ...current, reveal: frame.reveal })),
    });
    onHoursChange(next);
  };
  const toggleExpanded = (): void => {
    const next = focus >= 0 || !expanded;
    const target = next ? 1 : 0;
    if (focus >= 0) setFocus(-1);
    setExpanded(next);
    transitionRef.current?.setPingExpanded(next, {
      fromPingExpand: motion.expansion,
      onFrame: (frame) => setMotion((current) => ({ ...current, expansion: frame.pingExpandProgress })),
      onCancel: () => setMotion((current) => ({ ...current, expansion: target })),
      onComplete: () => setMotion((current) => ({ ...current, expansion: target })),
    });
  };
  const empty = status === 'ready'
    && (history === undefined || (isLoadHistory(history) ? history.empty : history.series.length === 0));
  const statusText = status === 'error' ? bilingual(lang, '读取记录失败', 'Could not load records')
    : empty ? bilingual(lang, '暂无历史记录', 'No history records') : '';

  return (
    <div ref={hostRef} id="detail-chart-card" class="km-load-chart glass-panel relative mt-4 overflow-hidden rounded-lg">
      <canvas ref={canvasRef} id="detail-slats-canvas" class="absolute top-0 left-0 block cursor-crosshair" aria-hidden="true" />
      <div class="relative z-10 px-4 pt-3.5 pb-0.5">
        <DetailHistoryToolbar hasPing={hasPing} tab={tab} hours={hours} lang={lang} onTabChange={selectTab} onHoursChange={selectHours} />
        <DetailHistoryLegend node={node} tab={tab} series={pingSeries} focus={focus} lang={lang} onFocus={setFocus} />
      </div>
      <div ref={plotRef} id="detail-plot-area" class="pointer-events-none relative z-10 w-full" style={{ height: plotHeight }}>
        <div ref={loaderRef} class="pointer-events-none absolute inset-0 z-10" aria-hidden="true" />
        <span id="detail-history-status" class="pointer-events-none absolute inset-0 z-10 grid place-items-center pb-7 text-xs text-muted-foreground empty:hidden" role="status">{statusText}</span>
        <div id="detail-yticks" data-axis="value" class="absolute inset-0">{axis?.y.map((tick, index) => (
          <span key={index} class={`absolute right-3.5 text-right mono-num leading-none ${tick.inset ? 'text-[9px]' : '-translate-y-1/2 text-[9.5px]'} ${tick.swatch ? 'inline-flex items-center justify-end gap-1 text-(--sg-tick-fg)' : 'text-(--sg-subtle-fg)'}`} style={{ top: tick.top, opacity: (tick.opacity ?? 1) * motion.reveal, textShadow: 'var(--sg-tick-shadow)' }}>
            {tick.swatch && <span aria-hidden="true" class="h-[8px] w-[2px] shrink-0 rounded-full opacity-85" style={{ background: tick.swatch }} />}
            {tick.swatch ? <span>{tick.label}</span> : tick.label}
          </span>
        ))}</div>
        <div id="detail-xticks" data-axis="time" class="absolute inset-0">{axis?.x.map((tick, index) => <span key={index} class="absolute mono-num text-[9.5px] leading-none text-(--sg-subtle-fg)" style={{ left: tick.left, top: axis.xTop, opacity: motion.reveal, transform: `translateX(${index === 0 ? '0%' : index === axis.x.length - 1 ? '-100%' : '-50%'})`, textShadow: 'var(--sg-tick-shadow)' }}>{tick.label}</span>)}</div>
        <DetailPingExpand count={tab === 'ping' ? pingSeries.length : 0} expanded={expanded && focus < 0} lang={lang} onClick={toggleExpanded} />
        <div id="detail-slats-tip" class={`bg-popover pointer-events-none absolute z-20 max-w-[calc(100%-16px)] flex-wrap items-center gap-y-0.5 rounded-sm px-2 py-1 mono-num text-[10px] ${tip ? 'inline-flex' : 'hidden'}`} style={{ left: tip?.left, top: tip?.top }}>{tip?.text}</div>
      </div>
    </div>
  );
}

export default DetailHistoryCard;
