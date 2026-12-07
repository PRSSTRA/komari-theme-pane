import { useEffect, useRef, useState } from 'preact/hooks';
import { createEmbeddedLoader } from '../../canvas/loading-controller';
import { detailColumnAtX, detailPlotHeight, drawDetailSlats, type DetailSlatsMeta } from '../../canvas/detail-load-ping';
import { DetailTransitionController } from '../../canvas/detail-transitions';
import type { HistoryBuckets, LoadHistory, LoadHistorySample, PingHistory, PingSeriesSample } from '../../core/history';
import { bilingual } from '../../core/i18n';
import type { DetailTab, HistoryHours, LangCode, LoadingEffect, NormalizedNode, ResolvedTheme } from '../../core/types';
import { Icon } from '../../ui/icons';
import { SegmentedTabs } from '../../ui/primitives';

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
interface AxisTick { readonly label: string; readonly top: number; readonly swatch?: string }
interface HistoryAxis {
  readonly signature: string;
  readonly x: readonly { readonly label: string; readonly left: number }[];
  readonly y: readonly AxisTick[];
  readonly xTop: number;
  readonly interval: string;
}

const HOURS: readonly HistoryHours[] = [1, 6, 24, 72, 168];
const PALETTE = ['var(--sg-series-ct)', 'var(--sg-series-cu)', 'var(--sg-series-cm)'] as const;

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
function formatSpan(milliseconds: number, lang: LangCode): string {
  const seconds = Math.max(1, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}${bilingual(lang, '分钟', 'm')}`;
  return `${Math.round(minutes / 60)}${bilingual(lang, '小时', 'h')}`;
}
function bucketInterval(sample: SampleView, focus: number): number | null {
  const candidates: HistoryBuckets[] = [];
  if (sample.load) candidates.push(sample.load.buckets);
  const ping = sample.ping ?? [];
  if (focus >= 0 && ping[focus]) candidates.push(ping[focus].buckets);
  else for (const series of ping) candidates.push(series.buckets);
  const spans = candidates.flatMap(({ starts, ends }) => starts.map((start, index) => {
    const end = ends[index];
    return end === undefined ? 0 : end - start;
  })).filter((span) => Number.isFinite(span) && span > 0);
  return spans.length ? Math.min(...spans) : null;
}
function relativeTimeLabels(history: LoadHistory | PingHistory, lang: LangCode): string[] {
  const duration = Math.max(0, history.endTime - history.startTime);
  return Array.from({ length: 6 }, (_, index) => {
    if (index === 5) return bilingual(lang, '现在', 'Now');
    const remaining = duration * (5 - index) / 5;
    const minutes = Math.max(1, Math.round(remaining / 60_000));
    return minutes < 60 ? `-${minutes}m` : `-${Math.round(minutes / 60)}h`;
  });
}
function buildAxis(
  meta: DetailSlatsMeta,
  history: LoadHistory | PingHistory,
  sample: SampleView,
  focus: number,
  lang: LangCode,
): HistoryAxis {
  const y: AxisTick[] = [];
  if (meta.mode === 'load') {
    meta.trackBounds.forEach((track, index) => {
      const swatch = index === 0 ? 'var(--sg-series-cpu)' : 'var(--sg-series-ram)';
      y.push(
        { label: '100%', top: track.topY, swatch },
        { label: '50', top: (track.topY + track.bottomY) / 2 },
        { label: '0', top: track.bottomY },
      );
    });
  } else if (meta.trackBounds.length === 1) {
    for (const ratio of [1, 0.75, 0.5, 0.25, 0]) {
      y.push({
        label: ratio === 1 ? `${Math.round(meta.maxY)}ms` : String(Math.round(meta.maxY * ratio)),
        top: meta.gridTopY + (meta.gridBottomY - meta.gridTopY) * (1 - ratio),
        swatch: ratio === 1 ? PALETTE[Math.max(0, focus) % PALETTE.length] : undefined,
      });
    }
  } else {
    meta.trackBounds.forEach((track, index) => {
      if (track.alpha <= 0.02) return;
      y.push(
        { label: `${Math.round(meta.maxY)}ms`, top: track.topY, swatch: PALETTE[index % PALETTE.length] },
        { label: '0', top: track.bottomY },
      );
    });
  }
  const labels = relativeTimeLabels(history, lang);
  const right = Math.max(54, meta.originX + meta.plotColumns * meta.pitchX);
  const x = labels.map((label, index) => ({ label, left: 14 + index / (labels.length - 1) * (right - 14) }));
  const interval = bucketInterval(sample, focus);
  const intervalText = interval === null ? '—' : formatSpan(interval, lang);
  const signature = [
    meta.mode, meta.maxY, meta.gridTopY, meta.gridBottomY, meta.plotColumns,
    ...y.flatMap((tick) => [tick.label, tick.top]), ...labels, intervalText,
  ].join(':');
  return { signature, x, y, xTop: meta.gridBottomY + 9, interval: intervalText };
}
function pingLoss(loss: number | null, lang: LangCode): string {
  if (loss === null) return '—';
  return loss > 0
    ? bilingual(lang, `丢包 ${loss.toFixed(1)}%`, `${loss.toFixed(1)}% loss`)
    : bilingual(lang, '0% 丢包', '0% loss');
}

export function DetailHistoryCard(props: DetailHistoryCardProps) {
  const { active, node, tab, hours, hasPing, status, history, lang, loadingEffect, onTabChange, onHoursChange } = props;
  const hostRef = useRef<HTMLDivElement>(null);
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
    if (active) return;
    transitionRef.current?.dispose();
    transitionRef.current = null;
    statusRef.current = status;
    setExpanded(false);
    setFocus(-1);
    setHoverColumn(-1);
    setTip(null);
    setMotion({ reveal: 1, expansion: 0 });
    setAxis(null);
  }, [active]);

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
    if (!host || !canvas) return;
    let frame = 0;
    const draw = (): void => {
      frame = 0;
      const model = modelRef.current;
      const width = Math.max(240, host.getBoundingClientRect().width || host.clientWidth || 320);
      const height = detailPlotHeight(model.tab, model.pingCount, model.expanded, model.focus >= 0);
      const dpr = Math.min(Math.max(globalThis.devicePixelRatio || 1, 1), 2);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const context = canvas.getContext('2d');
      if (!context) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      const count = columnsFor(width);
      const dormant = model.status !== 'ready';
      let meta: DetailSlatsMeta | null;
      if (model.tab === 'load') {
        const load = model.history && isLoadHistory(model.history) ? model.history : undefined;
        const sample = load?.sample(count, model.node.ramTotal * 1024 ** 3);
        sampleRef.current = { load: sample };
        meta = dormant || !sample
          ? drawDetailSlats(context, {
            mode: 'load', dormant: true, sample, width, height, plotTop: 0,
            plotHeight: height, theme: model.theme, reveal: model.motion.reveal,
            hoverColumn: model.hoverColumn,
          })
          : drawDetailSlats(context, {
            mode: 'load', dormant: false, sample, width, height, plotTop: 0,
            plotHeight: height, theme: model.theme, reveal: model.motion.reveal,
            hoverColumn: model.hoverColumn,
          });
      } else {
        const currentPing = model.history && !isLoadHistory(model.history) ? model.history : undefined;
        const series = currentPing?.sample(count).series ?? [];
        sampleRef.current = { ping: series };
        meta = drawDetailSlats(context, {
          mode: 'ping', dormant, series, expanded: model.expanded,
          expansionProgress: model.motion.expansion, focusIndex: model.focus,
          width, height, plotTop: 0, plotHeight: height, theme: model.theme,
          reveal: model.motion.reveal, hoverColumn: model.hoverColumn,
        });
      }
      metaRef.current = meta;
      const nextAxis = meta && model.history
        ? buildAxis(meta, model.history, sampleRef.current, model.focus, model.lang) : null;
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
        const allSeries = sample.ping ?? [];
        const activeFocus = modelRef.current.focus;
        const visibleSeries = activeFocus >= 0 && allSeries[activeFocus] ? [allSeries[activeFocus]] : allSeries;
        for (const series of visibleSeries) {
          const index = bucketIndex(series.buckets, column);
          time = bucketTime(series.buckets, index, modelRef.current.lang);
          const loss = series.losses[index];
          const value = loss !== null && loss !== undefined && loss >= 100
            ? bilingual(modelRef.current.lang, '超时', 'Timeout')
            : series.values[index] == null ? '—' : `${Math.round(series.values[index]!)}ms`;
          items.push(`${series.name} ${value}${loss != null && loss > 0 && loss < 100 ? ` (${loss.toFixed(1)}%)` : ''}`);
        }
      }
      setTip({ left: Math.max(8, Math.min(canvas.clientWidth - 190, x + 8)), top: Math.max(4, meta.gridTopY - 2), text: `${time} | ${items.join(' · ')}` });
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
    const next = !expanded;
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
  const recordTimesOnly = tab === 'ping'
    && (focus >= 0 ? Boolean(pingSeries[focus]?.recordTimesOnly) : pingSeries.some((series) => series.recordTimesOnly));

  return (
    <section id="detail-chart-card" class="km-load-chart glass-panel relative mt-4 overflow-hidden rounded-lg" aria-labelledby="detail-history-title">
      <div class="relative z-10 px-4 pt-3.5 pb-0.5">
        <div class="sg-detail-chart-toolbar mb-1.5 flex flex-wrap items-center justify-between gap-2">
          {hasPing ? <SegmentedTabs id="detail-history-tabs" role="tablist" ariaLabel={bilingual(lang, '图表类型', 'Chart type')} selected={tab} titleTabs options={[
            { value: 'load', label: bilingual(lang, '负载历史', 'Load History'), icon: <Icon name="chart" class="h-3.5 w-3.5" /> },
            { value: 'ping', label: bilingual(lang, 'Ping 延迟', 'Ping Latency'), icon: <Icon name="wifi" class="h-3.5 w-3.5" /> },
          ]} onSelect={selectTab} /> : <h2 id="detail-history-title" class="sg-detail-title h-9"><Icon name="chart" class="sg-panel-title-icon" /><span>{bilingual(lang, '负载历史', 'Load History')}</span></h2>}
          <SegmentedTabs ariaLabel={bilingual(lang, '时间范围', 'Time range')} selected={String(hours)} options={HOURS.map((value) => ({ value: String(value), label: `${value}h` }))} onSelect={(value) => selectHours(Number(value) as HistoryHours)} />
        </div>
        <div class="sg-detail-legend-slot flex flex-wrap items-center gap-1.5 text-[11px]">
          {tab === 'load' ? <>
            <span class="flex items-center gap-1.5"><span class="h-[7px] w-[7px] rounded-[1.5px] bg-(--sg-series-cpu)" />CPU · <strong class="mono-num">{node.online ? `${node.cpu.toFixed(1)}%` : '—'}</strong></span>
            <span class="flex items-center gap-1.5"><span class="h-[7px] w-[7px] rounded-[1.5px] bg-(--sg-series-ram)" />RAM · <strong class="mono-num">{node.online && node.ramTotal > 0 ? `${(node.ramUsed / node.ramTotal * 100).toFixed(1)}%` : '—'}</strong></span>
          </> : pingSeries.map((series, index) => {
            const readable = focus < 0 || focus === index;
            const latency = series.latest?.value == null ? '—' : `${Math.round(series.latest.value)}ms`;
            return <button key={series.id} type="button" class="sg-legend-chip" data-focused={String(focus === index)} data-muted={String(focus >= 0 && focus !== index)} data-tooltip={pingSeries.length > 1 ? bilingual(lang, '点击单独查看该线路', 'Click to isolate route') : undefined} onClick={() => pingSeries.length > 1 && setFocus(focus === index ? -1 : index)}><span class="h-[7px] w-[7px] rounded-[1.5px]" style={{ background: PALETTE[index % PALETTE.length] }} /><span>{series.name}{readable && <> · <strong class="mono-num">{latency}</strong> · <span class="mono-num">{pingLoss(series.avgLoss, lang)}</span></>}</span></button>;
          })}
          {axis && <span data-detail-record-interval class="basis-full text-muted-foreground">{bilingual(lang, '采样间隔', 'Sampling interval')} · <span class="mono-num">{axis.interval}</span></span>}
          {recordTimesOnly && <p class="basis-full text-muted-foreground">{bilingual(lang, '未提供统计区间的序列仅显示记录时间；空白不代表探测缺失。', 'Series without a reported interval show record times only. Blank columns do not indicate missed probes.')}</p>}
        </div>
      </div>
      <div ref={hostRef} id="detail-plot-area" class="relative z-10 w-full" style={{ height: plotHeight }}>
        <canvas ref={canvasRef} id="detail-slats-canvas" class="absolute inset-0 block h-full w-full cursor-crosshair" aria-hidden="true" />
        <div ref={loaderRef} class="pointer-events-none absolute inset-0 z-10" aria-hidden="true" />
        <span id="detail-history-status" class="pointer-events-none absolute inset-0 z-10 grid place-items-center pb-7 text-xs text-muted-foreground empty:hidden" role="status">{statusText}</span>
        <div id="detail-yticks" data-axis="value" class="pointer-events-none absolute inset-0 z-10">{axis?.y.map((tick, index) => <span key={`${tick.label}-${index}`} class="absolute right-3.5 inline-flex -translate-y-1/2 items-center gap-1 mono-num text-[9.5px] leading-none text-(--sg-tick-fg)" style={{ top: tick.top, textShadow: 'var(--sg-tick-shadow)' }}>{tick.swatch && <span class="h-2 w-0.5 rounded-full" style={{ background: tick.swatch }} />}{tick.label}</span>)}</div>
        <div id="detail-xticks" data-axis="time" class="pointer-events-none absolute inset-0 z-10">{axis?.x.map((tick, index) => <span key={`${tick.label}-${index}`} class="absolute mono-num text-[9.5px] leading-none text-(--sg-subtle-fg)" style={{ left: tick.left, top: axis.xTop, transform: `translateX(${index === 0 ? '0%' : index === axis.x.length - 1 ? '-100%' : '-50%'})`, textShadow: 'var(--sg-tick-shadow)' }}>{tick.label}</span>)}</div>
        {tab === 'ping' && pingSeries.length > 2 && <div class="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center"><button id="btn-detail-ping-expand" type="button" class="sg-ping-expand-btn pointer-events-auto" aria-expanded={expanded} aria-controls="detail-plot-area" data-tooltip={expanded ? bilingual(lang, '折叠线路', 'Collapse routes') : bilingual(lang, '展开线路', 'Expand routes')} onClick={toggleExpanded}><Icon name="chevron-down" class="h-3.5 w-3.5" /><span>{expanded ? bilingual(lang, '收起', 'Collapse') : bilingual(lang, '展开全部', 'Show all')}</span></button></div>}
        {tip && <div id="detail-slats-tip" class="bg-popover pointer-events-none absolute z-20 max-w-[calc(100%-16px)] rounded-sm px-2 py-1 mono-num text-[10px]" style={{ left: tip.left, top: tip.top }}>{tip.text}</div>}
      </div>
    </section>
  );
}

export default DetailHistoryCard;
