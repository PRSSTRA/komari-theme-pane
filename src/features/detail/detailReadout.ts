import type { HistoryBuckets, PingSeriesSample } from '../../core/history';
import { bilingual } from '../../core/i18n';
import type { LangCode } from '../../core/types';

interface TrackBound { readonly alpha: number }

interface PingReadoutOptions {
  readonly series: readonly PingSeriesSample[];
  readonly trackBounds: readonly TrackBound[];
  readonly column: number;
  readonly plotColumns: number;
  readonly focus: number;
  readonly historyStart: number;
  readonly historyEnd: number;
  readonly lang: LangCode;
}

export interface PingReadout {
  readonly time: string;
  readonly items: readonly string[];
}

function clock(timestamp: number, lang: LangCode): string {
  return new Date(timestamp).toLocaleTimeString(lang === 'zh-CN' ? 'zh-CN' : 'en', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function bucketRange(buckets: HistoryBuckets, index: number, lang: LangCode): string {
  const start = buckets.starts[index];
  if (start === undefined) return '';
  const end = buckets.ends[index];
  if (end === undefined || end === start) return clock(start, lang);
  return `${clock(start, lang)}–${clock(end, lang)}`;
}

function fallbackTime(options: PingReadoutOptions): string {
  const span = Math.max(0, options.historyEnd - options.historyStart);
  const timestamp = options.historyStart + (options.column + 0.5) * span / Math.max(1, options.plotColumns);
  return clock(timestamp, options.lang);
}

export function buildPingReadout(options: PingReadoutOptions): PingReadout {
  const focused = options.focus >= 0 ? options.series[options.focus] : undefined;
  const candidates = focused ? [focused] : options.series;
  const visible = candidates.filter((_, index) => (options.trackBounds[index]?.alpha ?? 0) > 0.5);
  const inspected = visible.map((series) => {
    const index = series.buckets.columns?.[options.column] ?? options.column;
    const value = series.values[index];
    const loss = series.losses[index];
    const hasReading = value != null || loss != null;
    return { series, value, loss, range: hasReading ? bucketRange(series.buckets, index, options.lang) : '' };
  });
  const ranges = inspected.map(({ range }) => range).filter(Boolean);
  const commonRange = ranges.length > 0 && ranges.every((range) => range === ranges[0]) ? ranges[0]! : '';
  const items = inspected.map(({ series, value, loss, range }) => {
    const timedOut = loss != null && loss >= 100;
    const reading = timedOut
      ? bilingual(options.lang, '超时', 'Timeout')
      : value == null ? '—' : `${Math.round(value)}ms`;
    const lossText = !timedOut && loss != null && loss > 0 ? ` (${loss.toFixed(1)}%)` : '';
    const rangeText = !commonRange && range ? ` @ ${range}` : '';
    return `${series.name} ${reading}${lossText}${rangeText}`;
  });
  return { time: commonRange || fallbackTime(options), items };
}
