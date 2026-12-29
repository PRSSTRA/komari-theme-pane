import { activateNodeFromKeyboard } from './nodeKeyboard';
import { FlagBadge } from '../../data/flags';
import {
  formatCapacity,
  formatPriceLabel,
  formatRateParts,
  formatTrafficGB,
  formatUptime,
  nodeStatusColor,
  toneColor,
} from '../../core/format';
import { isNodeFeatured } from '../../core/nodes';
import { quotaUsedTB } from '../../core/quota';
import type { DisplayPreferences, LangCode, NormalizedNode } from '../../core/types';
import { Icon, type IconName } from '../../ui/icons';
import { Tag } from '../../ui/primitives';
import { PinnedNodeBadge } from './PinnedNodeBadge';
import { unpinFeaturedNode } from '../../core/featured-nodes';
import {
  clampPercent,
  expireToneClass,
  hasBillingInfo,
  metricValueColor,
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
        class="sg-metric-val tabular-num"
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
      {detail && <span class="sg-metric-cap tabular-num">{detail}</span>}
    </div>
  );
}

interface CardTrafficProps {
  node: NormalizedNode;
  showTotal: boolean;
  showQuota: boolean;
  en: boolean;
}

function TrafficLane({ node, showTotal, en, upload }: Pick<CardTrafficProps, 'node' | 'showTotal' | 'en'> & { upload: boolean }) {
  const rate = node.online ? formatRateParts(upload ? node.netOut : node.netIn) : null;
  return (
    <div class="sg-traffic-live">
      <span class="sg-stat-label">
        <Icon name={upload ? 'arrow-up' : 'arrow-down'} />
        {upload ? (en ? 'Upload' : '上行') : (en ? 'Download' : '下行')}
      </span>
      <strong class="sg-traffic-live-val tabular-num" data-m-up={upload || undefined} data-m-down={!upload || undefined}>
        {rate ? <>{rate.value}<small> {rate.unit}</small></> : '—'}
      </strong>
      {showTotal && (
        <span class="sg-traffic-total">
          {en ? 'Total' : '累计'}
          <span class="tabular-num" data-m-totup={upload || undefined} data-m-totdown={!upload || undefined}>
            {formatTrafficGB(upload ? node.totalUpGB : node.totalDownGB)}
          </span>
        </span>
      )}
    </div>
  );
}

function CardTraffic({ node, showTotal, showQuota, en }: CardTrafficProps) {
  const used = quotaUsedTB(node);
  const quotaPercent = used === undefined ? undefined : ratioPercent(used, node.trafficLimitTB);
  const clamped = quotaPercent === undefined ? undefined : clampPercent(quotaPercent);
  return (
    <div class="sg-stat-tile sg-card-traffic">
      <div class="sg-traffic-grid">
        <TrafficLane node={node} showTotal={showTotal} en={en} upload />
        <TrafficLane node={node} showTotal={showTotal} en={en} upload={false} />
      </div>

      {showQuota && (
        <div class="sg-card-quota">
          <div class="sg-card-quota-head">
            <span class="sg-card-quota-left">
              <span class="sg-card-quota-label">{en ? 'Monthly Quota' : '月流量'}</span>
              <span class="sg-card-quota-pct tabular-num" style={{ color: quotaPercent !== undefined && quotaPercent >= 70 ? toneColor(quotaPercent) : undefined }}>
                {quotaPercent === undefined ? '—' : `${quotaPercent.toFixed(0)}%`}
              </span>
            </span>
            <span class="sg-card-quota-right">
              <span class="sg-card-quota-used tabular-num">{used === undefined ? '—' : `${used.toFixed(2)} TB`}</span>
              <span class="sg-card-quota-limit">
                {en ? 'of ' : '限 '}
                <span class="tabular-num">{node.trafficLimitTB.toFixed(1)} TB</span>
              </span>
            </span>
          </div>
          {quotaPercent !== undefined && clamped !== undefined && (
            <div role="progressbar" aria-label={en ? 'Monthly Quota' : '月流量'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(clamped)} data-slot="progress-track" class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div data-slot="progress-indicator" class="h-full rounded-full" style={{ width: `${clamped}%`, background: toneColor(quotaPercent) }} />
            </div>
          )}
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

function StatLabel({ icon, text }: { icon: IconName; text: string }) {
  return <dt class="sg-stat-label"><Icon name={icon} />{text}</dt>;
}

function LoadTile({ node, en }: { node: NormalizedNode; en: boolean }) {
  return (
    <dl class="sg-stat-tile">
      <div>
        <StatLabel icon="chart" text={en ? 'Load' : '负载'} />
        <dd data-m-load class="tabular-num">{node.load.toFixed(2)}</dd>
      </div>
      {node.temp > 0 && (
        <div>
          <StatLabel icon="temperature" text={en ? 'Temp' : '温度'} />
          <dd data-m-temp class="tabular-num" style={{ color: tempValueColor(node.temp) }}>{node.temp.toFixed(1)}°C</dd>
        </div>
      )}
    </dl>
  );
}

function BillingTile({ node, lang }: { node: NormalizedNode; lang: LangCode }) {
  const primary = node.price || node.billingAmount;
  return (
    <dl class="sg-stat-tile">
      {primary && (
        <div>
          <StatLabel icon="payment" text={lang === 'en' ? 'Amount' : '金额'} />
          <dd data-billing-price class="tabular-num">{formatPriceLabel(primary, lang)}</dd>
          {node.billingAmount && node.billingAmount !== primary && (
            <dd data-billing-amount class="tabular-num">{formatPriceLabel(node.billingAmount, lang)}</dd>
          )}
        </div>
      )}
      {node.expireDays !== null && (
        <div>
          <StatLabel icon="calendar" text={lang === 'en' ? 'Left' : '剩余'} />
          <dd data-expire-days class={`sg-expire-pill rounded-sm tabular-num ${expireToneClass(node.expireDays)}`}>
            {node.expireDays}d
          </dd>
        </div>
      )}
    </dl>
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
          {showLoad && <LoadTile node={node} en={en} />}
          {showBilling && <BillingTile node={node} lang={lang} />}
        </div>
      )}
      {showTags && (
        <div class="sg-card-tags">
          {node.tags.slice(0, maxTags).map((tag) => <Tag key={tag} class="sg-card-tag">{tag}</Tag>)}
          {node.tags.length > maxTags && (
            <span class="sg-card-tag-more tabular-num" title={node.tags.slice(maxTags).join(' · ')}>
              +{node.tags.length - maxTags}
            </span>
          )}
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
                  <h3 class="sg-card-name" title={node.name}>{node.name}</h3>
                  {isNodeFeatured(node, featuredNodes) && (
                    <PinnedNodeBadge node={node} lang={lang} loggedIn={loggedIn} onUnpin={onUnpin} />
                  )}
                </div>
                <div class="sg-card-meta-row">
                  <span class={`km-node-badge sg-card-status ${online ? '' : 'km-node-badge-offline'}`}>
                    <span
                      data-status-dot=""
                      aria-hidden="true"
                      class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]"
                      style={{ background: nodeStatusColor(node) }}
                    />
                    <span data-m-uptime class={`sg-card-meta-text ${online ? 'tabular-num ' : ''}${toneClass}`}>{uptimeText}</span>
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
                  label={en ? 'RAM' : '内存'}
                  metric="ram"
                  value={online && node.ramTotal > 0 ? `${ramPercent.toFixed(0)}%` : '—'}
                  percent={ramPercent}
                  online={online}
                  detail={roomy && online && node.ramTotal > 0
                    ? `${formatCapacity(node.ramUsed)}/${formatCapacity(node.ramTotal)}G`
                    : undefined}
                />
                <MetricColumn
                  label={en ? 'Disk' : '磁盘'}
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
