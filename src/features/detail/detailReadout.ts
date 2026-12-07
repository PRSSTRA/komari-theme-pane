import type { HistoryBuckets, LoadHistorySample, PingSeriesSample } from '../../core/history';
import { bilingual } from '../../core/i18n';
import type { LangCode } from '../../core/types';

interface TrackBound { readonly alpha: number }
interface BucketWindow {
  readonly start: number;
  readonly end: number;
  readonly range: string;
}

interface HistoryColumn {
  readonly column: number;
  readonly plotColumns: number;
  readonly historyStart: number;
  readonly historyEnd: number;
}

interface PingReadoutOptions extends HistoryColumn {
  readonly series: readonly PingSeriesSample[];
  readonly trackBounds: readonly TrackBound[];
  readonly focus: number;
  readonly lang: LangCode;
}

interface HistoryReadout {
  readonly time: string;
  readonly items: readonly string[];
}

function clock(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function bucketWindow(buckets: HistoryBuckets, index: number): BucketWindow | null {
  const start = buckets.starts[index];
  if (start === undefined) return null;
  const end = buckets.ends[index] ?? start;
  const range = end === start ? clock(start) : `${clock(start)}–${clock(end)}`;
  return { start, end, range };
}

export function buildLoadReadout(sample: LoadHistorySample, options: HistoryColumn): HistoryReadout {
  const index = sample.buckets.columns?.[options.column] ?? options.column;
  const cpu = sample.cpu[index], ram = sample.ram[index];
  return {
    time: bucketWindow(sample.buckets, index)?.range ?? fallbackTime(options),
    items: [`CPU ${cpu == null ? '—' : `${cpu.toFixed(1)}%`}`, `RAM ${ram == null ? '—' : `${ram.toFixed(1)}%`}`],
  };
}

function fallbackTime(options: HistoryColumn): string {
  const span = Math.max(0, options.historyEnd - options.historyStart);
  const timestamp = options.historyStart + (options.column + 0.5) * span / Math.max(1, options.plotColumns);
  return clock(timestamp);
}

export function buildPingReadout(options: PingReadoutOptions): HistoryReadout {
  const focused = options.focus >= 0 ? options.series[options.focus] : undefined;
  const candidates = focused ? [focused] : options.series;
  const visible = candidates.filter((_, index) => (options.trackBounds[index]?.alpha ?? 0) > 0.5);
  const inspected = visible.map((series) => {
    const index = series.buckets.columns?.[options.column] ?? options.column;
    const value = series.values[index];
    const loss = series.losses[index];
    const hasReading = value != null || loss != null;
    return { series, value, loss, window: hasReading ? bucketWindow(series.buckets, index) : null };
  });
  const firstWindow = inspected.find(({ window }) => window !== null)?.window;
  const commonRange = firstWindow
    && inspected.every(({ window }) => window === null
      || (window.start === firstWindow.start && window.end === firstWindow.end))
    ? firstWindow.range
    : '';
  const items = inspected.map(({ series, value, loss, window }) => {
    const timedOut = loss != null && loss >= 100;
    const reading = timedOut
      ? bilingual(options.lang, '超时 100%', 'Timeout 100%')
      : value == null ? '—' : `${Math.round(value)}ms`;
    const lossText = !timedOut && loss != null && loss > 0
      ? ` (${bilingual(options.lang, '丢包', 'loss')} ${loss.toFixed(1)}%)` : '';
    const rangeText = !commonRange && window ? ` @ ${window.range}` : '';
    return `${series.name} ${reading}${lossText}${rangeText}`;
  });
  return { time: commonRange || fallbackTime(options), items };
}
