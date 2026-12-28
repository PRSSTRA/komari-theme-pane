import { activateNodeFromKeyboard } from './nodeKeyboard';
import { FlagBadge } from '../../data/flags';
import {
  formatCapacity,
  formatPriceLabel,
  formatRate,
  formatTrafficGB,
  formatUptime,
  toneColor,
} from '../../core/format';
import { isNodeFeatured } from '../../core/nodes';
import type { DisplayPreferences, LangCode, NormalizedNode } from '../../core/types';
import { Tag } from '../../ui/primitives';
import { PinnedNodeBadge } from './PinnedNodeBadge';
import { unpinFeaturedNode } from '../../core/featured-nodes';
import {
  clampPercent,
  expireToneClass,
  hasBillingInfo,
  metricValueColor,
  NodeBilling,
  PinSaveStatus,
  ratioPercent,
  statusToneClass,
  tempValueColor,
} from './nodeParts';

export interface NodeCardGridProps {
  nodes: readonly NormalizedNode[];
  settings: DisplayPreferences;
  featuredNodes: readonly string[];
  loggedIn: boolean;
  lang: LangCode;
  onOpenDetail: (nodeId: string, trigger: HTMLElement) => void;
  onUnpin?: (nodeId: string) => void;
}

interface MetricColumnProps {
  label: string;
  metric: 'cpu' | 'ram' | 'disk';
  value: string;
  percent: number;
  online: boolean;
  detail?: string;
}

function MetricColumn({ label, metric, value, percent, online, detail }: MetricColumnProps) {
  const width = online ? clampPercent(percent) : 0;
  return (
    <div class="sg-metric-col">
      <span class="sg-metric-label">{label}</span>
      <span
        data-m-val={metric}
        class="sg-metric-val mono-num"
        style={{ color: metricValueColor(online, width) }}
      >
        {value}
      </span>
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
          style={{ width: `${width}%`, background: toneColor(width) }}
        />
      </div>
      {detail && <span class="sg-metric-cap mono-num">{detail}</span>}
    </div>
  );
}

interface CardTrafficProps {
  node: NormalizedNode;
  showTotal: boolean;
  showQuota: boolean;
  quotaPercent: number;
  en: boolean;
}

function CardTraffic({ node, showTotal, showQuota, quotaPercent, en }: CardTrafficProps) {
  const online = node.online === true;
  const upText = online ? formatRate(node.netOut) : '—';
  const downText = online ? formatRate(node.netIn) : '—';
  const clamped = clampPercent(quotaPercent);
  return (
    <div class="sg-stat-tile sg-card-traffic">
      <div class="sg-traffic-live mono-num">
        <span class="sg-traffic-pair">
          <span class="sg-dir-arrow" aria-hidden="true">↑</span>
          <strong data-m-up class={`sg-traffic-live-val ${online ? '' : 'sg-traffic-offline'}`}>
            {upText}
          </strong>
        </span>
        <span class="sg-traffic-pair">
          <span class="sg-dir-arrow" aria-hidden="true">↓</span>
          <strong data-m-down class={`sg-traffic-live-val ${online ? '' : 'sg-traffic-offline'}`}>
            {downText}
          </strong>
        </span>
      </div>

      {showTotal && (
        <div class="sg-traffic-total mono-num">
          <span class="sg-traffic-pair">
            <span class="sg-dir-arrow" aria-hidden="true">↑</span>
            <span data-m-totup>{formatTrafficGB(node.totalUpGB)}</span>
          </span>
          <span class="sg-traffic-pair">
            <span class="sg-dir-arrow" aria-hidden="true">↓</span>
            <span data-m-totdown>{formatTrafficGB(node.totalDownGB)}</span>
          </span>
        </div>
      )}

      {showQuota && (
        <div class="sg-card-quota">
          <div class="sg-card-quota-head">
            <span class="sg-card-quota-left">
              <span class="sg-card-quota-label">{en ? 'Monthly Quota' : '月流量'}</span>
              <span
                class="sg-card-quota-pct mono-num"
                style={{ color: quotaPercent >= 70 ? toneColor(quotaPercent) : undefined }}
              >
                {quotaPercent.toFixed(0)}%
              </span>
            </span>
            <span class="sg-card-quota-right mono-num">
              <span class="sg-card-quota-used">{node.trafficUsedTB.toFixed(2)} TB</span>
              <span class="sg-card-quota-limit">
                {en ? `of ${node.trafficLimitTB.toFixed(1)} TB` : `限 ${node.trafficLimitTB.toFixed(1)} TB`}
              </span>
            </span>
          </div>
          <div
            role="progressbar"
            aria-label={en ? 'Monthly Quota' : '月流量'}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(clamped)}
            data-slot="progress-track"
            class="h-1 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              data-slot="progress-indicator"
              class="h-full rounded-full"
              style={{ width: `${clamped}%`, background: toneColor(quotaPercent) }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

interface CardExtProps {
  node: NormalizedNode;
  showTags: boolean;
  showLoad: boolean;
  showBilling: boolean;
  maxTags: number;
  lang: LangCode;
}

function LoadInlineTile({ node, en }: { node: NormalizedNode; en: boolean }) {
  if (node.temp <= 0) {
    return (
      <div class="sg-stat-tile sg-stat-tile-inline">
        <span class="sg-stat-label">{en ? 'Load' : '负载'}</span>
        <span data-m-load class="sg-stat-val mono-num">{node.load.toFixed(2)}</span>
      </div>
    );
  }
  return (
    <div class="sg-stat-tile sg-stat-tile-inline">
      <span class="sg-stat-pair">
        <span class="sg-stat-label">{en ? 'Load' : '负载'}</span>
        <span data-m-load class="sg-stat-val mono-num">{node.load.toFixed(2)}</span>
      </span>
      <span class="sg-stat-pair">
        <span class="sg-stat-label">{en ? 'Temp' : '温度'}</span>
        <span data-m-temp class="sg-stat-val mono-num" style={{ color: tempValueColor(node.temp) }}>
          {node.temp.toFixed(0)}°C
        </span>
      </span>
    </div>
  );
}

function LoadStackTile({ node, en }: { node: NormalizedNode; en: boolean }) {
  return (
    <div class="sg-stat-tile sg-stat-tile-stack">
      <span class="sg-stat-label">
        {node.temp > 0 ? (en ? 'Load & Temp' : '负载与温度') : (en ? 'Load' : '负载')}
      </span>
      <div class="sg-stat-rows">
        <div class="sg-stat-row">
          <span class="sg-stat-key">{en ? 'Load' : '负载'}</span>
          <span data-m-load class="sg-stat-val mono-num">{node.load.toFixed(2)}</span>
        </div>
        {node.temp > 0 && (
          <div class="sg-stat-row">
            <span class="sg-stat-key">{en ? 'Temp' : '温度'}</span>
            <span data-m-temp class="sg-stat-val mono-num" style={{ color: tempValueColor(node.temp) }}>
              {node.temp.toFixed(0)}°C
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function BillingStackTile({ node, lang, en }: { node: NormalizedNode; lang: LangCode; en: boolean }) {
  const primary = node.price || node.billingAmount;
  const hasSecondary = Boolean(node.billingAmount && node.billingAmount !== primary);
  return (
    <div class="sg-stat-tile sg-stat-tile-stack">
      <span class="sg-stat-label">
        {node.expireDays !== null && primary
          ? (en ? 'Billing & Expiry' : '费用与到期')
          : (en ? 'Billing' : '费用')}
      </span>
      <div class="sg-stat-rows">
        {primary && (
          <div class="sg-stat-billing-price mono-num">
            <span data-billing-price class="sg-stat-val">{formatPriceLabel(primary, lang)}</span>
            {hasSecondary && (
              <span data-billing-amount class="sg-stat-sub">{formatPriceLabel(node.billingAmount, lang)}</span>
            )}
          </div>
        )}
        {node.expireDays !== null && (
          <div class="sg-stat-row">
            <span class="sg-stat-key">{en ? 'Left' : '剩余'}</span>
            <span data-expire-days class={`sg-expire-pill rounded-sm mono-num ${expireToneClass(node.expireDays)}`}>
              {node.expireDays}d
            </span>
          </div>
        )}
      </div>
    </div>
  );
}

function CardExt({ node, showTags, showLoad, showBilling, maxTags, lang }: CardExtProps) {
  const en = lang === 'en';
  const showStats = showLoad || showBilling;
  const bothStats = showLoad && showBilling;
  return (
    <div class="sg-card-ext">
      {showStats && (
        <div class="sg-card-stats" data-cols={bothStats ? '2' : '1'}>
          {bothStats ? (
            <>
              <LoadStackTile node={node} en={en} />
              <BillingStackTile node={node} lang={lang} en={en} />
            </>
          ) : showLoad ? (
            <LoadInlineTile node={node} en={en} />
          ) : (
            <div class="sg-stat-tile sg-stat-tile-inline">
              <span class="sg-stat-label">{en ? 'Billing' : '费用'}</span>
              <NodeBilling node={node} lang={lang} class="sg-card-billing mono-num" pillExpire />
            </div>
          )}
        </div>
      )}
      {showTags && (
        <div class="sg-card-tags">
          {node.tags.slice(0, maxTags).map((tag) => <Tag key={tag} class="sg-card-tag">{tag}</Tag>)}
        </div>
      )}
    </div>
  );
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
  const maxTags = compact ? 2 : roomy ? 4 : 3;
  const en = lang === 'en';

  return (
    <div data-density={settings.card_density} class="sg-cards-grid">
      <PinSaveStatus lang={lang} class="col-span-full empty:hidden px-1 text-xs text-(--sg-danger)" />
      {nodes.map((node) => {
        const online = node.online === true;
        const ramPercent = ratioPercent(node.ramUsed, node.ramTotal);
        const diskPercent = ratioPercent(node.diskUsed, node.diskTotal);
        const quotaPercent = ratioPercent(node.trafficUsedTB, node.trafficLimitTB);
        const showQuota = settings.show_traffic_bar && node.trafficLimitTB > 0;
        const showTags = settings.show_tags && node.tags.length > 0;
        const showTotal = settings.show_total_traffic;
        const showLoad = settings.show_load_temp && online;
        const showBilling = loggedIn === true && settings.show_pricing && hasBillingInfo(node);
        const hasExt = showTags || showLoad || showBilling;
        const uptimeText = online ? formatUptime(node.uptimeSec) : (en ? 'Offline' : '离线');
        const toneClass = statusToneClass(node);

        return (
          <article
            key={node.uuid}
            data-slot="card"
            data-node={node.uuid}
            tabIndex={0}
            role="button"
            aria-label={en ? `Open ${node.name}` : `打开 ${node.name}`}
            class={`km-node-card flex cursor-pointer flex-col rounded-lg bg-card ${online ? '' : 'sg-node-offline'}`}
            onClick={(event) => onOpenDetail(node.uuid, event.currentTarget)}
            onKeyDown={(event) => activateNodeFromKeyboard(event, node.uuid, onOpenDetail)}
          >
            <div class="sg-card-main">
              <div class="sg-card-id">
                <div class="sg-card-name-row">
                  <FlagBadge region={node.region} size="md" unsetLabel={en ? 'Region unset' : '未设置地区'} />
                  <h3 class="sg-card-name">{node.name}</h3>
                  {isNodeFeatured(node, featuredNodes) && (
                    <PinnedNodeBadge node={node} lang={lang} loggedIn={loggedIn} onUnpin={onUnpin} />
                  )}
                </div>
                <div class="sg-card-meta-row">
                  <span class={`km-node-badge sg-card-status ${online ? '' : 'km-node-badge-offline'}`}>
                    <span data-m-uptime class={`sg-card-meta-text mono-num ${toneClass}`}>{uptimeText}</span>
                  </span>
                </div>
              </div>

              <div class="sg-metrics-row">
                <MetricColumn
                  label="CPU"
                  metric="cpu"
                  value={online ? `${node.cpu.toFixed(1)}%` : '—'}
                  percent={node.cpu}
                  online={online}
                />
                <MetricColumn
                  label="RAM"
                  metric="ram"
                  value={online && node.ramTotal > 0 ? `${ramPercent.toFixed(0)}%` : '—'}
                  percent={ramPercent}
                  online={online}
                  detail={roomy && online && node.ramTotal > 0
                    ? `${formatCapacity(node.ramUsed)}/${formatCapacity(node.ramTotal)}G`
                    : undefined}
                />
                <MetricColumn
                  label="Disk"
                  metric="disk"
                  value={online && node.hasTelemetry && node.diskTotal > 0 ? `${diskPercent.toFixed(0)}%` : '—'}
                  percent={node.hasTelemetry ? diskPercent : 0}
                  online={online}
                  detail={roomy && online && node.hasTelemetry && node.diskTotal > 0
                    ? `${formatCapacity(node.diskUsed)}/${formatCapacity(node.diskTotal)}G`
                    : undefined}
                />
              </div>

              <CardTraffic
                node={node}
                showTotal={showTotal}
                showQuota={showQuota}
                quotaPercent={quotaPercent}
                en={en}
              />
            </div>

            {hasExt && (
              <CardExt
                node={node}
                showTags={showTags}
                showLoad={showLoad}
                showBilling={showBilling}
                maxTags={maxTags}
                lang={lang}
              />
            )}
          </article>
        );
      })}
    </div>
  );
}
