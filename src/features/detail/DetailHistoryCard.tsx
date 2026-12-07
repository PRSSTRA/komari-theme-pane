import { useEffect, useRef, useState } from 'preact/hooks';
import { createEmbeddedLoader } from '../../canvas/loading-controller';
import { detailColumnAtX, detailPlotHeight, drawDetailSlats, type DetailSlatsMeta } from '../../canvas/detail-load-ping';
import { DetailTransitionController } from '../../canvas/detail-transitions';
import type { LoadHistory, LoadHistorySample, PingHistory, PingSeriesSample } from '../../core/history';
import { bilingual } from '../../core/i18n';
import type { DetailTab, HistoryHours, LangCode, LoadingEffect, NormalizedNode, ResolvedTheme } from '../../core/types';
import { Icon } from '../../ui/icons';
import { SegmentedTabs } from '../../ui/primitives';

export type DetailHistoryStatus = 'loading' | 'ready' | 'error';

export interface DetailHistoryCardProps {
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
interface HoverTip { readonly left: number; readonly top: number; readonly text: string }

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
function bucketIndex(buckets: LoadHistorySample['buckets'], column: number): number {
  return buckets.columns?.[column] ?? column;
}
function bucketTime(buckets: LoadHistorySample['buckets'], index: number, lang: LangCode): string {
  const at = buckets.starts[index];
  if (at === undefined) return '—';
  return new Date(at).toLocaleTimeString(lang === 'zh-CN' ? 'zh-CN' : 'en', { hour: '2-digit', minute: '2-digit' });
}

export function DetailHistoryCard(props: DetailHistoryCardProps) {
  const { node, tab, hours, hasPing, status, history, lang, loadingEffect, onTabChange, onHoursChange } = props;
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loaderRef = useRef<HTMLDivElement>(null);
  const metaRef = useRef<DetailSlatsMeta | null>(null);
  const sampleRef = useRef<SampleView>({});
  const modelRef = useRef(props);
  const scheduleRef = useRef<(() => void) | null>(null);
  const transitionRef = useRef<DetailTransitionController | null>(null);
  const statusRef = useRef<DetailHistoryStatus>(status);
  const [expanded, setExpanded] = useState(false);
  const [focus, setFocus] = useState(-1);
  const [hoverColumn, setHoverColumn] = useState(-1);
  const [tip, setTip] = useState<HoverTip | null>(null);
  const [motion, setMotion] = useState<MotionState>({ reveal: 1, expansion: 0 });
  modelRef.current = props;
  transitionRef.current ??= new DetailTransitionController();

  const ping = history && !isLoadHistory(history) ? history : undefined;
  const pingSeries = ping?.series ?? [];
  const plotHeight = detailPlotHeight(tab, pingSeries.length, expanded, focus >= 0);

  useEffect(() => {
    const host = loaderRef.current;
    if (!host) return;
    const loader = createEmbeddedLoader(host, { effect: loadingEffect });
    if (status === 'loading') loader.start();
    else loader.stop();
    return () => loader.destroy();
  }, [loadingEffect, status]);

  useEffect(() => {
    if (statusRef.current === status) return;
    statusRef.current = status;
    transitionRef.current?.fadeState(status === 'ready' ? 'ready' : 'loading', {
      fromReveal: status === 'ready' ? 0 : motion.reveal,
      toReveal: status === 'ready' ? 1 : 0.2,
      onFrame: (frame) => setMotion((current) => ({ ...current, reveal: frame.reveal })),
    });
  }, [status]);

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
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    let frame = 0;
    const draw = (): void => {
      frame = 0;
      const model = modelRef.current;
      const width = Math.max(240, host.getBoundingClientRect().width || host.clientWidth || 320);
      const pingCount = model.history && !isLoadHistory(model.history) ? model.history.series.length : 0;
      const height = detailPlotHeight(model.tab, pingCount, expanded, focus >= 0);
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
      if (model.tab === 'load') {
        const load = model.history && isLoadHistory(model.history) ? model.history : undefined;
        const sample = load?.sample(count, model.node.ramTotal * 1024 ** 3);
        sampleRef.current = { load: sample };
        metaRef.current = dormant || !sample
          ? drawDetailSlats(context, {
            mode: 'load', dormant: true, sample, width, height, plotTop: 0, plotHeight: height,
            theme: model.theme, reveal: motion.reveal, hoverColumn,
          })
          : drawDetailSlats(context, {
            mode: 'load', dormant: false, sample, width, height, plotTop: 0, plotHeight: height,
            theme: model.theme, reveal: motion.reveal, hoverColumn,
          });
      } else {
        const currentPing = model.history && !isLoadHistory(model.history) ? model.history : undefined;
        const series = currentPing?.sample(count).series ?? [];
        sampleRef.current = { ping: series };
        metaRef.current = drawDetailSlats(context, {
          mode: 'ping', dormant, series, expanded, expansionProgress: motion.expansion, focusIndex: focus,
          width, height, plotTop: 0, plotHeight: height, theme: model.theme, reveal: motion.reveal, hoverColumn,
        });
      }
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
      } else for (const series of sample.ping ?? []) {
        const index = bucketIndex(series.buckets, column);
        time = bucketTime(series.buckets, index, modelRef.current.lang);
        const loss = series.losses[index] ?? 0;
        const value = loss >= 100 ? bilingual(modelRef.current.lang, '超时', 'Timeout') : `${Math.round(series.values[index] ?? 0)}ms`;
        items.push(`${series.name} ${value}${loss > 0 && loss < 100 ? ` (${loss.toFixed(1)}%)` : ''}`);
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
    };
  }, [expanded, focus, hoverColumn, motion.expansion, motion.reveal]);

  useEffect(() => { scheduleRef.current?.(); });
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
    if (focus >= 0) setFocus(-1);
    setExpanded(next);
    transitionRef.current?.setPingExpanded(next, {
      fromPingExpand: motion.expansion,
      onFrame: (frame) => setMotion((current) => ({ ...current, expansion: frame.pingExpandProgress })),
    });
  };
  const empty = status === 'ready'
    && (history === undefined || (isLoadHistory(history) ? history.empty : history.series.length === 0));
  const statusText = status === 'error' ? bilingual(lang, '读取记录失败', 'Could not load records')
    : empty ? bilingual(lang, '暂无历史记录', 'No history records') : '';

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
          </> : pingSeries.map((series, index) => <button key={series.id} type="button" class="sg-legend-chip" data-focused={String(focus === index)} data-muted={String(focus >= 0 && focus !== index)} data-tooltip={pingSeries.length > 1 ? bilingual(lang, '点击单独查看该线路', 'Click to isolate route') : undefined} onClick={() => pingSeries.length > 1 && setFocus(focus === index ? -1 : index)}><span class="h-[7px] w-[7px] rounded-[1.5px]" style={{ background: PALETTE[index % PALETTE.length] }} /><span>{series.name} · <strong class="mono-num">{series.latest?.value == null ? '—' : `${Math.round(series.latest.value)}ms`}</strong></span></button>)}
        </div>
      </div>
      <div ref={hostRef} id="detail-plot-area" class="relative z-10 w-full" style={{ height: plotHeight }}>
        <canvas ref={canvasRef} id="detail-slats-canvas" class="absolute inset-0 block h-full w-full cursor-crosshair" aria-hidden="true" />
        <div ref={loaderRef} class="pointer-events-none absolute inset-0 z-10" aria-hidden="true" />
        <span id="detail-history-status" class="pointer-events-none absolute inset-0 z-10 grid place-items-center pb-7 text-xs text-muted-foreground empty:hidden" role="status">{statusText}</span>
        {tab === 'ping' && pingSeries.length > 2 && <div class="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center"><button id="btn-detail-ping-expand" type="button" class="sg-ping-expand-btn pointer-events-auto" aria-expanded={expanded} aria-controls="detail-plot-area" data-tooltip={expanded ? bilingual(lang, '折叠线路', 'Collapse routes') : bilingual(lang, '展开线路', 'Expand routes')} onClick={toggleExpanded}><Icon name="chevron-down" class="h-3.5 w-3.5" /><span>{expanded ? bilingual(lang, '收起', 'Collapse') : bilingual(lang, '展开全部', 'Show all')}</span></button></div>}
        {tip && <div id="detail-slats-tip" class="bg-popover pointer-events-none absolute z-20 max-w-[calc(100%-16px)] rounded-sm px-2 py-1 mono-num text-[10px]" style={{ left: tip.left, top: tip.top }}>{tip.text}</div>}
      </div>
    </section>
  );
}

export default DetailHistoryCard;
