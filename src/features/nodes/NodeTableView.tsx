import { activateNodeFromKeyboard } from './nodeKeyboard';
import { FlagBadge } from '../../data/flags';
import {
  formatRateParts,
  formatTrafficPartsGB,
  formatTrafficQuota,
  formatUptime,
  nodeStatusColor,
  toneColor,
} from '../../core/format';
import { formatNodeGroupsLabel, isNodeFeatured } from '../../core/nodes';
import { quotaUsedTB } from '../../core/quota';
import type { DisplayPreferences, LangCode, NormalizedNode } from '../../core/types';
import { PinnedNodeBadge } from './PinnedNodeBadge';
import { unpinFeaturedNode } from '../../core/featured-nodes';
import {
  clampPercent,
  hasBillingInfo,
  metricValueColor,
  NodeBilling,
  PinSaveStatus,
  ratioPercent,
  statusToneClass,
} from './nodeParts';

export interface NodeTableViewProps {
  nodes: readonly NormalizedNode[];
  settings: DisplayPreferences;
  featuredNodes: readonly string[];
  loggedIn: boolean;
  lang: LangCode;
  onOpenDetail: (nodeId: string, trigger: HTMLElement) => void;
  onUnpin?: (nodeId: string) => void;
}

interface ListMeterCellProps {
  ariaLabel: string;
  metric: 'cpu' | 'ram' | 'disk';
  value: string;
  percent: number;
  online: boolean;
}

function ListMeterCell({ ariaLabel, metric, value, percent, online }: ListMeterCellProps) {
  const width = online ? clampPercent(percent) : 0;
  return (
    <div role="cell" class="sg-list-cell-meter tabular-num">
      <div class="sg-list-meter-bar">
        <div
          role="progressbar"
          aria-label={ariaLabel}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(width)}
          data-slot="progress-track"
          class="sg-micro-track"
        >
          <div
            data-m-bar={metric}
            data-slot="progress-indicator"
            class="sg-micro-fill"
            style={{ width: `${width}%`, background: toneColor(width) }}
          />
        </div>
      </div>
      <span data-m-val={metric} class="sg-metric-val" style={{ color: metricValueColor(online, width) }}>
        {value}
      </span>
    </div>
  );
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
  const maxTags = compact ? 2 : roomy ? 4 : 3;
  const showBilling = loggedIn === true && settings.show_pricing;
  const columns = [
    'minmax(min(230px, 40cqi), 2.15fr)',
    'minmax(96px, 106px)',
    'repeat(2, minmax(90px, 100px))',
    'minmax(114px, 0.78fr)',
  ];
  if (settings.show_total_traffic) columns.push('minmax(102px, 0.72fr)');
  if (settings.show_traffic_bar) columns.push('minmax(98px, 0.74fr)');
  if (settings.show_load_temp) columns.push('minmax(78px, 0.56fr)');
  columns.push(showBilling ? 'minmax(106px, 0.72fr)' : 'minmax(74px, 0.52fr)');
  const en = lang === 'en';

  return (
    <div class="sg-wide-list-shell" data-density={settings.card_density}>
      <PinSaveStatus lang={lang} class="empty:hidden px-1 pb-2 text-xs text-(--sg-danger)" />
      <div
        data-slot="table-container"
        class="sg-wide-list-scroll sg-scroll-thin"
        role="region"
        aria-label={en ? 'Node list' : '节点列表'}
        tabIndex={0}
      >
        <div
          data-slot="table"
          role="table"
          aria-label={en ? 'Nodes' : '节点'}
          class="km-ui-table sg-wide-list text-left text-xs"
          style={{ '--sg-table-cols': columns.join(' ') }}
        >
          <div data-slot="table-header" role="rowgroup">
            <div role="row" class="sg-list-header">
              <div role="columnheader" class="sg-list-sticky">{en ? 'Node / Region' : '节点 / 区域'}</div>
              <div role="columnheader" class="min-w-0">CPU</div>
              <div role="columnheader" class="min-w-0">{en ? 'RAM' : '内存'}</div>
              <div role="columnheader" class="min-w-0">{en ? 'Disk' : '磁盘'}</div>
              <div role="columnheader" class="min-w-0 whitespace-nowrap">{en ? 'Live Speed' : '实时速率'}</div>
              {settings.show_total_traffic && (
                <div role="columnheader" class="min-w-0 whitespace-nowrap">{en ? 'Total Traffic' : '累计流量'}</div>
              )}
              {settings.show_traffic_bar && (
                <div role="columnheader" class="min-w-0 whitespace-nowrap">{en ? 'Monthly Quota' : '月流量'}</div>
              )}
              {settings.show_load_temp && (
                <div role="columnheader" class="min-w-0 whitespace-nowrap">{en ? 'Load / Temp' : '负载 / 温度'}</div>
              )}
              <div role="columnheader" class="min-w-0 whitespace-nowrap">
                {showBilling ? (en ? 'Uptime / Billing' : '在线 / 费用') : (en ? 'Uptime' : '在线时长')}
              </div>
            </div>
          </div>

          <div data-slot="table-body" role="rowgroup" class="sg-table-body">
            {nodes.map((node) => {
              const online = node.online === true;
              const ramPercent = ratioPercent(node.ramUsed, node.ramTotal);
              const diskPercent = ratioPercent(node.diskUsed, node.diskTotal);
              const up = formatRateParts(online ? node.netOut : 0);
              const down = formatRateParts(online ? node.netIn : 0);
              const totalUp = formatTrafficPartsGB(node.totalUpGB);
              const totalDown = formatTrafficPartsGB(node.totalDownGB);
              const quota = formatTrafficQuota(quotaUsedTB(node), node.trafficLimitTB, lang);
              const hasBilling = showBilling && hasBillingInfo(node);
              const toneClass = statusToneClass(node);
              const groupLabel = formatNodeGroupsLabel(node, lang);
              const tagsSuffix = settings.show_tags && node.tags.length > 0
                ? ` · ${node.tags.slice(0, maxTags).join(' / ')}`
                : '';

              return (
                <div
                  key={node.uuid}
                  data-slot="table-row"
                  role="row"
                  data-node={node.uuid}
                  tabIndex={0}
                  aria-label={en ? `Open ${node.name}` : `打开 ${node.name}`}
                  class={`km-ui-table-row rounded-lg bg-card ${online ? '' : 'sg-node-offline'}`}
                  onClick={(event) => onOpenDetail(node.uuid, event.currentTarget)}
                  onKeyDown={(event) => activateNodeFromKeyboard(event, node.uuid, onOpenDetail)}
                >
                  <div role="rowheader" class="sg-list-sticky sg-list-cell-id">
                    <span aria-hidden="true" class="sg-list-id-surface bg-card" />
                    <div class="sg-list-id-top">
                      <span
                        data-m-dot=""
                        aria-hidden="true"
                        class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]"
                        style={{ background: nodeStatusColor(node) }}
                      />
                      <FlagBadge region={node.region} size="md" unsetLabel={en ? 'Region unset' : '未设置地区'} />
                      <span class="sg-list-name" title={node.name}>{node.name}</span>
                      {isNodeFeatured(node, featuredNodes) && (
                        <PinnedNodeBadge node={node} lang={lang} loggedIn={loggedIn} onUnpin={onUnpin} />
                      )}
                    </div>
                    <div class="sg-list-sub" title={`${groupLabel}${tagsSuffix}`}>{groupLabel}{tagsSuffix}</div>
                  </div>

                  <ListMeterCell
                    ariaLabel={`${node.name} CPU`}
                    metric="cpu"
                    value={online ? `${node.cpu.toFixed(1)}%` : '—'}
                    percent={node.cpu}
                    online={online}
                  />
                  <ListMeterCell
                    ariaLabel={`${node.name} ${en ? 'RAM' : '内存'}`}
                    metric="ram"
                    value={online && node.ramTotal > 0 ? `${ramPercent.toFixed(0)}%` : '—'}
                    percent={ramPercent}
                    online={online}
                  />
                  <ListMeterCell
                    ariaLabel={`${node.name} ${en ? 'Disk' : '磁盘'}`}
                    metric="disk"
                    value={online && node.hasTelemetry && node.diskTotal > 0 ? `${diskPercent.toFixed(0)}%` : '—'}
                    percent={node.hasTelemetry ? diskPercent : 0}
                    online={online}
                  />

                  <div role="cell" class="sg-list-cell-right sg-list-cell-rate tabular-num">
                    {online ? (
                      <>
                        <div class="sg-rate-line">
                          <span class="sg-dir-arrow" aria-hidden="true">↑</span>
                          <span data-m-up>{up.value}</span>
                          <span data-m-up-unit class="text-(--sg-subtle-fg)">{up.unit}</span>
                        </div>
                        <div class="sg-rate-line text-muted-foreground">
                          <span class="sg-dir-arrow" aria-hidden="true">↓</span>
                          <span data-m-down>{down.value}</span>
                          <span data-m-down-unit class="text-(--sg-subtle-fg)">{down.unit}</span>
                        </div>
                      </>
                    ) : (
                      <div class="sg-rate-line-empty text-(--sg-subtle-fg)">
                        <span data-m-up>—</span>
                        <span data-m-down class="sr-only">—</span>
                      </div>
                    )}
                  </div>

                  {settings.show_total_traffic && (
                    <div role="cell" class="sg-list-cell-right sg-list-cell-total tabular-num">
                      <div class="sg-traffic-line">
                        <span class="sg-dir-arrow" aria-hidden="true">↑</span>
                        <span data-m-totup>{totalUp.value}</span>
                        <span data-m-totup-unit class="text-(--sg-subtle-fg)">{totalUp.unit}</span>
                      </div>
                      <div class="sg-traffic-line text-muted-foreground">
                        <span class="sg-dir-arrow" aria-hidden="true">↓</span>
                        <span data-m-totdown>{totalDown.value}</span>
                        <span data-m-totdown-unit class="text-(--sg-subtle-fg)">{totalDown.unit}</span>
                      </div>
                    </div>
                  )}

                  {settings.show_traffic_bar && (
                    <div role="cell" class="sg-list-cell-right sg-list-cell-quota">
                      <div class="truncate tabular-num" style={{ color: quota.hasQuota && quota.percent !== undefined && quota.percent >= 70 ? toneColor(quota.percent) : undefined }}>
                        {quota.value}
                      </div>
                      {quota.hasQuota && quota.percent !== undefined ? (
                        <div
                          role="progressbar"
                          aria-label={`${node.name} ${en ? 'quota' : '月流量'}`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={Math.round(clampPercent(quota.percent))}
                          data-slot="progress-track"
                          class="sg-micro-track sg-list-quota-track"
                        >
                          <div
                            data-slot="progress-indicator"
                            class="sg-micro-fill"
                            style={{ width: `${clampPercent(quota.percent)}%`, background: toneColor(quota.percent) }}
                          />
                        </div>
                      ) : (
                        <div class="text-[11px] text-(--sg-subtle-fg)">{quota.hasQuota ? '—' : quota.unlimitedLabel}</div>
                      )}
                    </div>
                  )}

                  {settings.show_load_temp && (
                    <div role="cell" class="sg-list-cell-right sg-list-cell-load tabular-num">
                      <div data-m-load class={online ? '' : 'text-(--sg-subtle-fg)'}>
                        {online ? node.load.toFixed(2) : '—'}
                      </div>
                      {online && node.temp > 0 && (
                        <div class="text-[11px] text-(--sg-subtle-fg)">{node.temp.toFixed(1)}°C</div>
                      )}
                    </div>
                  )}

                  <div role="cell" class="sg-list-cell-right sg-list-cell-uptime">
                    <div data-m-uptime class={`${online ? 'tabular-num ' : ''}${toneClass}`}>
                      {online ? formatUptime(node.uptimeSec) : (en ? 'Offline' : '离线')}
                    </div>
                    {hasBilling && (
                      <div class="mt-1 truncate text-[11px] text-(--sg-subtle-fg)">
                        <NodeBilling node={node} lang={lang} class="text-(--sg-subtle-fg)" />
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
