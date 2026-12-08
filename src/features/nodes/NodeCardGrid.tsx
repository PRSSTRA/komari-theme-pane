import type { JSX } from 'preact';
import { FlagBadge } from '../../data/flags';
import {
  formatCapacity,
  formatPriceLabel,
  formatRate,
  formatTrafficGB,
  formatUptime,
  nodeStatusColor,
  toneColor,
} from '../../core/format';
import { isNodeFeatured } from '../../core/nodes';
import type { DisplayPreferences, LangCode, NormalizedNode } from '../../core/types';
import { NodeBadge, Tag } from '../../ui/primitives';
import { PinnedNodeBadge } from './PinnedNodeBadge';
import { pinSaveFailure, unpinFeaturedNode } from '../../core/featured-nodes';

export interface NodeCardGridProps {
  nodes: readonly NormalizedNode[];
  settings: DisplayPreferences;
  featuredNodes: readonly string[];
  loggedIn: boolean;
  lang: LangCode;
  onOpenDetail: (nodeId: string, trigger: HTMLElement) => void;
  onUnpin?: (nodeId: string) => void;
}

interface MeterProps {
  label: string;
  metric: 'cpu' | 'ram' | 'disk';
  value: string;
  percent: number;
  detail?: string;
}

function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
}

function percent(used: number, total: number): number {
  return total > 0 ? used / total * 100 : 0;
}

function Meter({ label, metric, value, percent: valuePercent, detail }: MeterProps) {
  const width = clampPercent(valuePercent);
  const color = toneColor(width);
  return (
    <div class="space-y-1">
      <div class="flex items-center justify-between text-[11px]">
        <span class="text-muted-foreground">{label}</span>
        <span data-m-val={metric} class="mono-num font-medium" style={{ color: width >= 70 ? color : 'var(--foreground)' }}>
          {value}
          {detail && <span class="ml-1 font-normal text-[var(--sg-subtle-fg)]">{detail}</span>}
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(width)}
        data-slot="progress-track"
        class="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          data-m-bar={metric}
          data-slot="progress-indicator"
          class="h-full rounded-full"
          style={{ width: `${width}%`, background: color }}
        />
      </div>
    </div>
  );
}

function Billing({ node, lang }: { node: NormalizedNode; lang: LangCode }) {
  const primary = node.price || node.billingAmount;
  return (
    <span class="text-muted-foreground">
      {primary && <span data-billing-price>{formatPriceLabel(primary, lang)}</span>}
      {node.billingAmount && node.billingAmount !== primary && (
        <span data-billing-amount> · {formatPriceLabel(node.billingAmount, lang)}</span>
      )}
      {primary && node.expireDays !== null && ' · '}
      {node.expireDays !== null && <span data-expire-days>{node.expireDays}d</span>}
    </span>
  );
}


function activate(
  event: JSX.TargetedKeyboardEvent<HTMLElement>,
  nodeId: string,
  onOpenDetail: NodeCardGridProps['onOpenDetail'],
): void {
  if (event.target !== event.currentTarget
    || event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  onOpenDetail(nodeId, event.currentTarget);
}

export function NodeCardGrid({
  nodes,
  settings,
  featuredNodes,
  loggedIn,
  lang,
  onOpenDetail,
  onUnpin = unpinFeaturedNode,
}: NodeCardGridProps) {
  const compact = settings.card_density === 'compact';
  const roomy = settings.card_density === 'roomy';
  const minCardWidth = compact ? '272px' : roomy ? '360px' : '320px';
  const gap = compact ? 'gap-3' : roomy ? 'gap-4' : 'gap-3.5';
  return (
    <div
      data-density={settings.card_density}
      class={`grid ${gap} px-4 pb-4 pt-1`}
      style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${minCardWidth}), 1fr))` }}
    >
      <p role="status" aria-live="polite" class="col-span-full empty:hidden px-1 text-xs text-(--sg-danger)">
        {pinSaveFailure.value === 'nodes' ? (lang === 'en' ? 'Pinned nodes could not be saved' : '未能保存置顶节点') : ''}
      </p>
      {nodes.map((node) => {
        const ramPercent = percent(node.ramUsed, node.ramTotal);
        const diskPercent = percent(node.diskUsed, node.diskTotal);
        const quotaPercent = percent(node.trafficUsedTB, node.trafficLimitTB);
        const showTags = settings.show_tags && node.tags.length > 0;
        const showLoad = settings.show_load_temp && node.online === true;
        const showBilling = loggedIn === true
          && settings.show_pricing
          && Boolean(node.price || node.billingAmount || node.expireDays !== null);
        const hasFooter = showTags || showLoad || showBilling;
        return (
          <article
            key={node.uuid}
            data-slot="card"
            data-node={node.uuid}
            tabIndex={0}
            role="button"
            aria-label={lang === 'en' ? `Open ${node.name}` : `打开 ${node.name}`}
            class={`km-node-card relative flex cursor-pointer flex-col rounded-lg bg-card hover:bg-card/80 ${compact ? 'gap-3 p-4' : 'gap-4 p-5'} ${node.online === true ? '' : 'sg-node-offline'}`}
            onClick={(event) => onOpenDetail(node.uuid, event.currentTarget)}
            onKeyDown={(event) => activate(event, node.uuid, onOpenDetail)}
          >
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  <FlagBadge region={node.region} size="md" unsetLabel={lang === 'en' ? 'Region unset' : '未设置地区'} />
                  <h3 class="truncate text-sm font-medium tracking-tight">{node.name}</h3>
                  {isNodeFeatured(node, featuredNodes) && (
                    <PinnedNodeBadge node={node} lang={lang} loggedIn={loggedIn} onUnpin={onUnpin} />
                  )}
                </div>
              </div>
              <NodeBadge class={node.online === true ? 'mono-num' : 'mono-num km-node-badge-offline'}>
                <span
                  data-m-dot=""
                  aria-hidden="true"
                  class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]"
                  style={{ background: nodeStatusColor(node) }}
                />
                <span data-m-uptime>{node.online === true ? formatUptime(node.uptimeSec) : lang === 'en' ? 'Offline' : '离线'}</span>
              </NodeBadge>
            </div>

            <div class={`grid ${compact ? 'grid-cols-3 gap-2.5' : roomy ? 'grid-cols-1 gap-2.5' : 'grid-cols-1 gap-2'}`}>
              <Meter label="CPU" metric="cpu" value={node.online === true ? `${node.cpu.toFixed(1)}%` : '—'} percent={node.online === true ? node.cpu : 0} />
              <Meter
                label="RAM"
                metric="ram"
                value={node.online === true && node.ramTotal > 0 ? `${ramPercent.toFixed(0)}%` : '—'}
                percent={node.online === true ? ramPercent : 0}
                detail={!compact && node.online === true && node.ramTotal > 0
                  ? `${formatCapacity(node.ramUsed)}/${formatCapacity(node.ramTotal)}G`
                  : undefined}
              />
              <Meter
                label="Disk"
                metric="disk"
                value={node.hasTelemetry && node.diskTotal > 0 ? `${diskPercent.toFixed(0)}%` : '—'}
                percent={diskPercent}
                detail={!compact && node.hasTelemetry && node.diskTotal > 0
                  ? `${formatCapacity(node.diskUsed)}/${formatCapacity(node.diskTotal)}G`
                  : undefined}
              />
            </div>

            <div class="rounded-md border px-2.5 py-2 text-[11px]">
              <div class="mono-num flex items-center justify-between">
                <span class="text-muted-foreground">↑ <strong data-m-up class="font-medium text-foreground">{formatRate(node.online === true ? node.netOut : 0)}</strong></span>
                <span class="text-muted-foreground">↓ <strong data-m-down class="font-medium text-foreground">{formatRate(node.online === true ? node.netIn : 0)}</strong></span>
              </div>
              {settings.show_total_traffic && (
                <div class="mono-num mt-1 flex items-center justify-between text-[10.5px] text-[var(--sg-subtle-fg)]">
                  <span>↑ <span data-m-totup>{formatTrafficGB(node.totalUpGB)}</span></span>
                  <span>↓ <span data-m-totdown>{formatTrafficGB(node.totalDownGB)}</span></span>
                </div>
              )}
              {settings.show_traffic_bar && node.trafficLimitTB > 0 && (
                <div class="mt-2 space-y-1">
                  <div class="mono-num flex items-center justify-between text-[10px] text-[var(--sg-subtle-fg)]">
                    <span>{lang === 'en' ? 'Quota' : '月流量'}</span>
                    <span>{node.trafficUsedTB.toFixed(2)} / {node.trafficLimitTB.toFixed(1)} TB ({quotaPercent.toFixed(0)}%)</span>
                  </div>
                  <div data-slot="progress-track" class="h-1 w-full overflow-hidden rounded-full bg-muted">
                    <div data-slot="progress-indicator" class="h-full rounded-full" style={{ width: `${clampPercent(quotaPercent)}%`, background: toneColor(quotaPercent) }} />
                  </div>
                </div>
              )}
            </div>

            {hasFooter && (
              <div class={`mt-auto flex min-h-[24px] flex-wrap items-center gap-2 pt-0.5 text-[11px] text-[var(--sg-subtle-fg)] ${showTags ? 'justify-between' : 'justify-end'}`}>
                {showTags && (
                  <div class="flex flex-wrap items-center gap-1.5">
                    {node.tags.slice(0, compact ? 2 : roomy ? 4 : 3).map((tag) => (
                      <Tag key={tag}>{tag}</Tag>
                    ))}
                  </div>
                )}
                {(showLoad || showBilling) && (
                  <div class="mono-num flex items-center gap-2">
                    {showLoad && <span data-m-load>L {node.load.toFixed(2)}</span>}
                    {showLoad && node.temp > 0 && <span>{node.temp.toFixed(0)}°C</span>}
                    {showBilling && <Billing node={node} lang={lang} />}
                  </div>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
