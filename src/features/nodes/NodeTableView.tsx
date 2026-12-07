import type { JSX } from 'preact';
import { FlagBadge } from '../../data/flags';
import {
  formatPriceLabel,
  formatRateParts,
  formatTrafficPartsGB,
  formatTrafficQuota,
  formatUptime,
  nodeStatusColor,
  toneColor,
} from '../../core/format';
import { formatNodeGroupsLabel, isNodeFeatured } from '../../core/nodes';
import type { DisplayPreferences, LangCode, NormalizedNode } from '../../core/types';
import { Icon } from '../../ui/icons';
import { NodeBadge } from '../../ui/primitives';
import { TactileButton } from '../../ui/tactile';
import { unpinFeaturedNode, unpinSaveFailed } from './unpinQueue';

export interface NodeTableViewProps {
  nodes: readonly NormalizedNode[];
  settings: DisplayPreferences;
  featuredNodes: readonly string[];
  loggedIn: boolean;
  lang: LangCode;
  onOpenDetail: (nodeId: string, trigger: HTMLElement) => void;
  onUnpin?: (nodeId: string) => void;
}

interface Column {
  min: number;
  track: string;
}

function percent(used: number, total: number): number {
  return total > 0 ? used / total * 100 : 0;
}

function MiniBar({ value, label }: { value: number; label: string }) {
  const safe = Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(safe)}
      data-slot="progress-track"
      class="mt-1 h-1 w-14 overflow-hidden rounded-full bg-muted"
    >
      <div class="h-full rounded-full" style={{ width: `${safe}%`, background: toneColor(safe) }} />
    </div>
  );
}

function Billing({ node, lang }: { node: NormalizedNode; lang: LangCode }) {
  const primary = node.price || node.billingAmount;
  return (
    <div class="truncate text-[11px] text-[var(--sg-subtle-fg)]">
      {primary && <span data-billing-price>{formatPriceLabel(primary, lang)}</span>}
      {node.billingAmount && node.billingAmount !== primary && (
        <span data-billing-amount> · {formatPriceLabel(node.billingAmount, lang)}</span>
      )}
      {primary && node.expireDays !== null && ' · '}
      {node.expireDays !== null && <span data-expire-days>{node.expireDays}d</span>}
    </div>
  );
}

function activate(
  event: JSX.TargetedKeyboardEvent<HTMLDivElement>,
  nodeId: string,
  onOpenDetail: NodeTableViewProps['onOpenDetail'],
): void {
  if (event.target !== event.currentTarget
    || event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  onOpenDetail(nodeId, event.currentTarget);
}

export function NodeTableView({
  nodes,
  settings,
  featuredNodes,
  loggedIn,
  lang,
  onOpenDetail,
  onUnpin = unpinFeaturedNode,
}: NodeTableViewProps) {
  const compact = settings.card_density === 'compact';
  const roomy = settings.card_density === 'roomy';
  const showBilling = loggedIn === true && settings.show_pricing;
  const columns: Column[] = [
    { min: 220, track: 'minmax(220px, 2.6fr)' },
    { min: 76, track: 'minmax(76px, .8fr)' },
    { min: 76, track: 'minmax(76px, .8fr)' },
    { min: 76, track: 'minmax(76px, .8fr)' },
    { min: 112, track: 'minmax(112px, 1fr)' },
  ];
  if (settings.show_total_traffic) columns.push({ min: 104, track: 'minmax(104px, .92fr)' });
  if (settings.show_traffic_bar) columns.push({ min: 98, track: 'minmax(98px, .9fr)' });
  if (settings.show_load_temp) columns.push({ min: 82, track: 'minmax(82px, .72fr)' });
  columns.push(showBilling
    ? { min: 108, track: 'minmax(108px, .8fr)' }
    : { min: 78, track: 'minmax(78px, .56fr)' });
  const gridColumns = columns.map(({ track }) => track).join(' ');
  const minWidth = columns.reduce((total, { min }) => total + min, 24);
  const en = lang === 'en';

  return (
    <div class="px-4 pb-4 pt-1" data-density={settings.card_density}>
      <p role="status" aria-live="polite" class="empty:hidden px-1 pb-2 text-xs text-(--sg-danger)">
        {unpinSaveFailed.value ? (lang === 'en' ? 'Pinned nodes could not be saved' : '未能保存置顶节点') : ''}
      </p>
      <div data-slot="table-container" class="sg-table-shell overflow-hidden rounded-lg bg-card">
        <div class="sg-scroll-thin overflow-x-auto">
          <div
            data-slot="table"
            role="table"
            aria-label={en ? 'Nodes' : '节点'}
            class="km-ui-table w-full text-left text-xs"
            style={{ minWidth: `${minWidth}px`, '--sg-table-cols': gridColumns }}
          >
            <div data-slot="table-header" role="rowgroup" class="px-3">
              <div role="row" class={`sg-table-grid items-center text-[11px] font-medium text-muted-foreground ${roomy ? 'py-3' : 'py-2.5'}`}>
                <div role="columnheader" class="min-w-0 px-2.5">{en ? 'Node / Region' : '节点 / 区域'}</div>
                <div role="columnheader" class="min-w-0 px-2.5">CPU</div>
                <div role="columnheader" class="min-w-0 px-2.5">{en ? 'RAM' : '内存'}</div>
                <div role="columnheader" class="min-w-0 px-2.5">{en ? 'Disk' : '磁盘'}</div>
                <div role="columnheader" class="min-w-0 px-2.5 whitespace-nowrap">{en ? 'Live Speed' : '实时速率'}</div>
                {settings.show_total_traffic && <div role="columnheader" class="min-w-0 px-2.5 whitespace-nowrap">{en ? 'Total Traffic' : '累计流量'}</div>}
                {settings.show_traffic_bar && <div role="columnheader" class="min-w-0 px-2.5">{en ? 'Monthly Quota' : '月流量'}</div>}
                {settings.show_load_temp && <div role="columnheader" class="min-w-0 px-2.5">{en ? 'Load / Temp' : '负载 / 温度'}</div>}
                <div role="columnheader" class="min-w-0 px-2.5 text-right">
                  {showBilling ? (en ? 'Uptime / Billing' : '在线 / 费用') : (en ? 'Uptime' : '在线时长')}
                </div>
              </div>
            </div>
            <div class="px-1.5 pb-1.5">
              <div data-slot="table-body" role="rowgroup" class={`sg-table-body p-1.5 ${roomy ? 'space-y-1' : 'space-y-0.5'}`}>
                {nodes.map((node) => {
                  const ramPercent = percent(node.ramUsed, node.ramTotal);
                  const diskPercent = percent(node.diskUsed, node.diskTotal);
                  const up = formatRateParts(node.online === true ? node.netOut : 0);
                  const down = formatRateParts(node.online === true ? node.netIn : 0);
                  const totalUp = formatTrafficPartsGB(node.totalUpGB);
                  const totalDown = formatTrafficPartsGB(node.totalDownGB);
                  const quota = formatTrafficQuota(node.trafficUsedTB, node.trafficLimitTB, lang);
                  const hasBilling = showBilling
                    && Boolean(node.price || node.billingAmount || node.expireDays !== null);
                  return (
                    <div
                      key={node.uuid}
                      data-slot="table-row"
                      role="row"
                      data-node={node.uuid}
                      tabIndex={0}
                      aria-label={en ? `Open ${node.name}` : `打开 ${node.name}`}
                      class={`km-ui-table-row sg-table-row sg-table-grid cursor-pointer items-center ${compact ? 'py-1.5' : roomy ? 'py-2.5' : 'py-2'} ${node.online === true ? '' : 'sg-node-offline'}`}
                      onClick={(event) => onOpenDetail(node.uuid, event.currentTarget)}
                      onKeyDown={(event) => activate(event, node.uuid, onOpenDetail)}
                    >
                      <div role="cell" class="min-w-0 px-2.5">
                        <div class="flex items-center gap-2">
                          <span
                            aria-hidden="true"
                            class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]"
                            style={{ background: nodeStatusColor(node) }}
                          />
                          <span data-tooltip={node.region} class="shrink-0"><FlagBadge region={node.region} size="md" /></span>
                          <span class="truncate font-medium">{node.name}</span>
                          {isNodeFeatured(node, featuredNodes) && (loggedIn ? (
                            <TactileButton type="button" data-unpin-node={node.uuid}
                              class="sg-pin-badge-btn shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)"
                              title={en ? 'Click to unpin' : '点击取消置顶'}
                              data-tooltip={en ? 'Click to unpin' : '点击取消置顶'}
                              aria-label={en ? `Click to unpin ${node.name}` : `点击取消置顶 ${node.name}`}
                              onClick={(event) => {
                                event.stopPropagation();
                                onUnpin(node.uuid);
                              }}
                              onKeyDown={(event) => event.stopPropagation()}>
                              <NodeBadge class="px-1">
                                <Icon name="pin" class="size-3" />
                                <span class="sr-only">{en ? 'Pinned' : '置顶'}</span>
                              </NodeBadge>
                            </TactileButton>
                          ) : (
                            <span data-tooltip={en ? 'Pinned' : '置顶'}>
                              <NodeBadge class="px-1">
                                <Icon name="pin" class="size-3" />
                                <span class="sr-only">{en ? 'Pinned' : '置顶'}</span>
                              </NodeBadge>
                            </span>
                          ))}
                          {node.online !== true && (
                            <NodeBadge class="km-node-badge-offline">{en ? 'Offline' : '离线'}</NodeBadge>
                          )}
                        </div>
                        <div class="mt-0.5 truncate pl-3.5 text-[11px] text-[var(--sg-subtle-fg)]">
                          {formatNodeGroupsLabel(node, lang)}
                          {settings.show_tags && node.tags.length > 0 && ` · ${node.tags.slice(0, 2).join(' / ')}`}
                        </div>
                      </div>
                      <div role="cell" class="mono-num min-w-0 px-2.5">
                        <div style={{ color: node.cpu >= 70 ? toneColor(node.cpu) : 'var(--foreground)' }}>{node.online === true ? `${node.cpu.toFixed(1)}%` : '—'}</div>
                        <MiniBar value={node.online === true ? node.cpu : 0} label={`${node.name} CPU`} />
                      </div>
                      <div role="cell" class="mono-num min-w-0 px-2.5">
                        <div style={{ color: ramPercent >= 70 ? toneColor(ramPercent) : 'var(--foreground)' }}>{node.online === true && node.ramTotal > 0 ? `${ramPercent.toFixed(0)}%` : '—'}</div>
                        <MiniBar value={node.online === true ? ramPercent : 0} label={`${node.name} RAM`} />
                      </div>
                      <div role="cell" class="mono-num min-w-0 px-2.5">
                        <div>{node.hasTelemetry && node.diskTotal > 0 ? `${diskPercent.toFixed(0)}%` : '—'}</div>
                        <MiniBar value={node.hasTelemetry ? diskPercent : 0} label={`${node.name} Disk`} />
                      </div>
                      <div role="cell" class="mono-num min-w-0 px-2.5 whitespace-nowrap">
                        <div class="sg-rate-line"><span class="sg-dir-arrow" aria-hidden="true">↑</span><span>{up.value}</span><span class="text-[var(--sg-subtle-fg)]">{up.unit}</span></div>
                        <div class="sg-rate-line text-muted-foreground"><span class="sg-dir-arrow" aria-hidden="true">↓</span><span>{down.value}</span><span class="text-[var(--sg-subtle-fg)]">{down.unit}</span></div>
                      </div>
                      {settings.show_total_traffic && (
                        <div role="cell" class="mono-num min-w-0 px-2.5 whitespace-nowrap">
                          <div class="sg-traffic-line"><span class="sg-dir-arrow" aria-hidden="true">↑</span><span>{totalUp.value}</span><span class="text-[var(--sg-subtle-fg)]">{totalUp.unit}</span></div>
                          <div class="sg-traffic-line text-muted-foreground"><span class="sg-dir-arrow" aria-hidden="true">↓</span><span>{totalDown.value}</span><span class="text-[var(--sg-subtle-fg)]">{totalDown.unit}</span></div>
                        </div>
                      )}
                      {settings.show_traffic_bar && (
                        <div role="cell" class="mono-num min-w-0 px-2.5 whitespace-nowrap">
                          <div class="truncate">{quota.value}</div>
                          {quota.hasQuota ? <MiniBar value={quota.percent} label={`${node.name} quota`} /> : <div class="text-[10px] text-[var(--sg-subtle-fg)]">{quota.unlimitedLabel}</div>}
                        </div>
                      )}
                      {settings.show_load_temp && (
                        <div role="cell" class="mono-num min-w-0 px-2.5 whitespace-nowrap">
                          <div>{node.online === true ? node.load.toFixed(2) : '—'}</div>
                          {node.online === true && node.temp > 0 && <div class="text-[11px] text-[var(--sg-subtle-fg)]">{node.temp.toFixed(1)}°C</div>}
                        </div>
                      )}
                      <div role="cell" class="mono-num min-w-0 px-2.5 text-right whitespace-nowrap">
                        <div>{node.online === true ? formatUptime(node.uptimeSec) : en ? 'Offline' : '离线'}</div>
                        {hasBilling && <Billing node={node} lang={lang} />}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
