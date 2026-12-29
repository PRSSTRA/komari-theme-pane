import type { HistoryBuckets, LoadHistorySample, PingSeriesSample } from '../../core/history';
import { bilingual } from '../../core/i18n';
import type { LangCode } from '../../core/types';
import { PING_SWATCHES } from './DetailHistoryChrome';

interface HistoryColumn {
  readonly column: number;
  readonly plotColumns: number;
  readonly historyStart: number;
  readonly historyEnd: number;
}

interface PingReadoutOptions extends HistoryColumn {
  readonly series: readonly PingSeriesSample[];
  readonly trackBounds: readonly { readonly alpha: number }[];
  readonly focus: number;
  readonly lang: LangCode;
}

interface Reading {
  readonly label: string;
  readonly value: string;
  readonly swatch: string;
  readonly timedOut?: boolean;
  readonly loss?: string;
  readonly range?: string;
}

export interface HistoryReadout {
  readonly time: string;
  readonly items: readonly Reading[];
}

function clock(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function bucketRange(buckets: HistoryBuckets, index: number): string | undefined {
  const start = buckets.starts[index];
  if (start === undefined) return undefined;
  const end = buckets.ends[index] ?? start;
  return end === start ? clock(start) : `${clock(start)}–${clock(end)}`;
}

function finishReadout(items: Reading[], options: HistoryColumn): HistoryReadout {
  const range = items[0]?.range;
  if (range && items.every((item) => item.range === range)) {
    return { time: range, items: items.map(({ range: _range, ...item }) => item) };
  }
  const { historyStart: start, historyEnd: end, column, plotColumns } = options;
  return { time: clock(start + (column + 0.5) * (end - start) / plotColumns), items };
}

export function buildLoadReadout(sample: LoadHistorySample, options: HistoryColumn, lang: LangCode = 'en'): HistoryReadout {
  const index = sample.buckets.columns?.[options.column] ?? options.column;
  const range = bucketRange(sample.buckets, index);
  const cpu = sample.cpu[index], ram = sample.ram[index];
  return finishReadout([
    { label: 'CPU', value: cpu == null ? '—' : `${cpu.toFixed(1)}%`,
      swatch: 'var(--sg-series-cpu)', range: cpu == null ? undefined : range },
    { label: bilingual(lang, '内存', 'RAM'), value: ram == null ? '—' : `${ram.toFixed(1)}%`,
      swatch: 'var(--sg-series-ram)', range: ram == null ? undefined : range },
  ], options);
}

export function buildPingReadout(options: PingReadoutOptions): HistoryReadout {
  const focused = options.focus >= 0 ? options.series[options.focus] : undefined;
  const candidates = focused ? [focused] : options.series;
  const items: Reading[] = [];
  candidates.forEach((series, track) => {
    if ((options.trackBounds[track]?.alpha ?? 0) <= 0.5) return;
    const index = series.buckets.columns?.[options.column] ?? options.column;
    const value = series.values[index];
    const loss = series.losses[index];
    const timedOut = loss != null && loss >= 100;
    items.push({
      label: series.name,
      value: timedOut ? bilingual(options.lang, '超时 100%', 'Timeout 100%') : value == null ? '—' : `${Math.round(value)}ms`,
      swatch: timedOut ? 'var(--sg-danger)' : PING_SWATCHES[(focused ? options.focus : track) % PING_SWATCHES.length]!,
      timedOut,
      loss: !timedOut && loss != null && loss > 0 ? `(${bilingual(options.lang, '丢包', 'loss')} ${loss.toFixed(1)}%)` : undefined,
      range: value != null || loss != null ? bucketRange(series.buckets, index) : undefined,
    });
  });
  return finishReadout(items, options);
}
