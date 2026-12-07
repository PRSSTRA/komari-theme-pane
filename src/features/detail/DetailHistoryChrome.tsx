import { formatCapacity } from '../../core/format';
import type { PingHistory } from '../../core/history';
import { bilingual } from '../../core/i18n';
import type { DetailTab, HistoryHours, LangCode, NormalizedNode } from '../../core/types';
import { Icon } from '../../ui/icons';
import { SegmentedTabs } from '../../ui/primitives';

const RANGES = [{ value: '1', label: '1h' }, { value: '6', label: '6h' }, { value: '24', label: '24h' }] as const;
export const PING_SWATCHES = ['var(--sg-series-ct)', 'var(--sg-series-cu)', 'var(--sg-series-cm)'] as const;
const DOT = 'h-[7px] w-[7px] shrink-0 rounded-[1.5px]';

interface ToolbarProps {
  readonly hasPing: boolean;
  readonly tab: DetailTab;
  readonly hours: HistoryHours;
  readonly lang: LangCode;
  readonly onTabChange: (tab: DetailTab) => void;
  readonly onHoursChange: (hours: HistoryHours) => void;
}

export function DetailHistoryToolbar({ hasPing, tab, hours, lang, onTabChange, onHoursChange }: ToolbarProps) {
  const loadTitle = bilingual(lang, '负载历史', 'Load History');
  return (
    <div class="sg-detail-chart-toolbar mb-1.5 flex flex-wrap items-center justify-between gap-2">
      <div id="detail-chart-header-left" class="flex items-center">
        {hasPing ? <SegmentedTabs class="inline-flex h-9" optionAttribute="data-dtab" ariaLabel={bilingual(lang, '图表类型', 'Chart type')} selected={tab} titleTabs options={[
          { value: 'load', label: loadTitle, icon: <Icon name="chart" class="h-3.5 w-3.5 shrink-0" /> },
          { value: 'ping', label: bilingual(lang, 'Ping 延迟', 'Ping Latency'), icon: <Icon name="wifi" class="h-3.5 w-3.5 shrink-0" /> },
        ]} onSelect={onTabChange} /> : <h2 id="detail-history-title" class="sg-detail-title h-9"><Icon name="chart" class="sg-panel-title-icon" /><span>{loadTitle}</span></h2>}
      </div>
      <SegmentedTabs class="inline-flex h-9" optionAttribute="data-dhours" ariaLabel={bilingual(lang, '时间范围', 'Time range')} selected={String(hours)} options={RANGES} onSelect={(value) => onHoursChange(Number(value) as HistoryHours)} />
    </div>
  );
}

interface LegendProps {
  readonly node: NormalizedNode;
  readonly tab: DetailTab;
  readonly series: PingHistory['series'];
  readonly focus: number;
  readonly lang: LangCode;
  readonly onFocus: (index: number) => void;
}

function LoadLegend({ node }: Pick<LegendProps, 'node'>) {
  const hasRam = node.online && node.ramTotal > 0;
  return (
    <div id="detail-load-legend" class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
      <span class="flex items-center gap-1.5"><span class={`${DOT} bg-(--sg-series-cpu)`} />CPU (%) · <strong class="mono-num text-foreground">{node.online ? `${node.cpu.toFixed(1)}%` : '—'}</strong></span>
      <span class="flex items-center gap-1.5"><span class={`${DOT} bg-(--sg-series-ram)`} />RAM (%) · <strong class="mono-num text-foreground">{hasRam ? `${(node.ramUsed / node.ramTotal * 100).toFixed(1)}%` : '—'}</strong>{hasRam && <>{' '}<span class="mono-num text-[10.5px] text-(--sg-subtle-fg)">({formatCapacity(node.ramUsed)} / {formatCapacity(node.ramTotal)} GB)</span></>}</span>
    </div>
  );
}

function PingLegend({ series, focus, lang, onFocus }: Omit<LegendProps, 'node' | 'tab'>) {
  if (!series.length) return null;
  const canIsolate = series.length > 1;
  const tip = bilingual(lang, '点击单独查看该线路（再次点击恢复全部）', 'Click to isolate route (click again to show all)');
  return (
    <div class="-mx-2 flex w-[calc(100%+16px)] flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px]">
      {series.map(({ id, name, latest, avgLoss }, index) => {
        const loss = avgLoss === null ? '—' : avgLoss > 0
          ? bilingual(lang, `丢包 ${avgLoss.toFixed(1)}%`, `${avgLoss.toFixed(1)}% loss`)
          : bilingual(lang, '0% 丢包', '0% loss');
        const lossTone = avgLoss !== null && avgLoss >= 3 ? 'text-(--sg-danger)'
          : avgLoss !== null && avgLoss > 0 ? 'text-(--sg-warn)' : 'text-(--sg-subtle-fg)';
        const latency = latest?.value == null ? '—' : `${Math.round(latest.value)}ms`;
        const content = <>
          <span class={DOT} style={{ background: PING_SWATCHES[index % PING_SWATCHES.length] }} />
          <span class="min-w-0 break-words leading-[1.35]">{name} · <strong class="mono-num whitespace-nowrap text-foreground">{latency}</strong> · <span class={`mono-num whitespace-nowrap ${lossTone}`}>{loss}</span></span>
        </>;
        return canIsolate
          ? <button key={id} type="button" class="sg-legend-chip" data-ping-focus={index} data-focused={String(focus === index)} data-muted={String(focus >= 0 && focus !== index)} data-tooltip={tip} title={tip} onClick={() => onFocus(focus === index ? -1 : index)}>{content}</button>
          : <span key={id} class="sg-legend-chip" style={{ cursor: 'default' }}>{content}</span>;
      })}
      {series.some(({ recordTimesOnly }) => recordTimesOnly) && <p class="basis-full px-2 text-muted-foreground">{bilingual(lang, '未提供统计区间的序列仅显示记录时间；空白不代表探测缺失。', 'Series without a reported interval show record times only. Blank columns do not indicate missed probes.')}</p>}
    </div>
  );
}

export function DetailHistoryLegend({ node, tab, series, focus, lang, onFocus }: LegendProps) {
  return (
    <div id="detail-legend-slot" class="sg-detail-legend-slot">
      {tab === 'load' ? <LoadLegend node={node} /> : <PingLegend series={series} focus={focus} lang={lang} onFocus={onFocus} />}
    </div>
  );
}

export function DetailPingExpand({ count, expanded, lang, onClick, chevron, reveal, inert }: {
  readonly count: number;
  readonly expanded: boolean;
  readonly lang: LangCode;
  readonly onClick: () => void;
  readonly chevron?: number;
  readonly reveal?: number;
  readonly inert?: boolean;
}) {
  const title = expanded ? bilingual(lang, '收起其余测速节点', 'Collapse routes')
    : bilingual(lang, `展开全部 ${count} 个测速节点`, `Expand all ${count} routes`);
  return (
    <div id="detail-ping-expand-wrap" inert={inert} class="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center empty:hidden"
      style={{ opacity: reveal, transform: reveal === undefined ? undefined : `translateY(${(1 - reveal) * 3}px)` }}>
      {count > 2 && <button id="btn-detail-ping-expand" type="button" class="sg-ping-expand-btn pointer-events-auto" aria-expanded={expanded} aria-controls="detail-plot-area" data-tooltip={title} title={title} onClick={onClick}>
        <span id="detail-ping-expand-label">{expanded ? bilingual(lang, '收起', 'Collapse') : bilingual(lang, `展开全部 ${count} 条`, `Show all ${count}`)}</span>
        <Icon name="chevron-down" style={chevron === undefined ? undefined : { transition: 'none', transform: `rotate(${chevron * 180}deg)` }} />
      </button>}
    </div>
  );
}
