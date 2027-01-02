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
          <span>{en ? 'Total' : '累计'}</span>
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
          <span class="sg-card-quota-label">{en ? 'Monthly Quota' : '月流量'}</span>
          <span class="sg-card-quota-amount tabular-num">
            <span class="sg-card-quota-used">{used === undefined ? '—' : `${used.toFixed(2)} TB`}</span>
            {' / '}
            <span>{node.trafficLimitTB.toFixed(1)} TB</span>
          </span>
          <span class="sg-card-quota-pct tabular-num" style={{ color: quotaPercent !== undefined && quotaPercent >= 70 ? toneColor(quotaPercent) : undefined }}>
            {quotaPercent === undefined ? '—' : `${quotaPercent.toFixed(0)}%`}
          </span>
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

const countFormat = new Intl.NumberFormat('en');

interface CardExtProps extends Pick<NodeCardGridProps, 'settings' | 'loggedIn' | 'lang'> {
  node: NormalizedNode;
  maxTags: number;
}

function StatLabel({ icon, text }: { icon: IconName; text: string }) {
  return <dt class="sg-stat-label"><Icon name={icon} /><span>{text}</span></dt>;
}

function CountStat({ icon, label, value }: { icon: 'process' | 'tcp' | 'udp'; label: string; value: number }) {
  return (
    <div>
      <StatLabel icon={icon} text={label} />
      <dd>{countFormat.format(value)}</dd>
    </div>
  );
}

function cycleLabel(days: number, en: boolean) {
  if (days === 30) return en ? '/mo' : '/月';
  if (days === 90) return en ? '/qtr' : '/季';
  if (days === 365) return en ? '/yr' : '/年';
  return en ? `/${days}d` : `/${days} 天`;
}

function BillingFields({ node, lang, inline }: Pick<CardExtProps, 'node' | 'lang'> & { inline: boolean }) {
  const primary = node.price || node.billingAmount;
  return (
    <>
      {primary && (
        <div>
          <StatLabel icon="payment" text={lang === 'en' ? 'Amount' : '金额'} />
          <dd data-billing-price>
            {formatPriceLabel(primary, lang)}
            {inline && node.billingCycleDays > 0 && !primary.includes('/') && (
              <span>{cycleLabel(node.billingCycleDays, lang === 'en')}</span>
            )}
          </dd>
          {node.billingAmount && node.billingAmount !== primary && (
            <dd data-billing-amount>{formatPriceLabel(node.billingAmount, lang)}</dd>
          )}
        </div>
      )}
      {node.expireDays !== null && (
        <div>
          <StatLabel icon="calendar" text={lang === 'en' ? 'Left' : '剩余'} />
          <dd data-expire-days class={`sg-expire-pill ${expireToneClass(node.expireDays)}`}>
            {node.expireDays}{inline && lang !== 'en' ? ' 天' : 'd'}
          </dd>
        </div>
      )}
    </>
  );
}

function CardExt({ node, settings, loggedIn, maxTags, lang }: CardExtProps) {
  const live = node.online === true && node.hasTelemetry;
  const load = live && settings.show_load_temp && node.loadKnown !== false;
  const temp = live && settings.show_load_temp && node.temp > 0;
  const counts = live && settings.show_process_connections &&
    (node.proc !== undefined || node.tcp !== undefined || node.udp !== undefined);
  const billing = loggedIn === true && settings.show_pricing && hasBillingInfo(node);
  const tags = settings.show_tags && node.tags.length > 0;
  const inlineBilling = billing && counts;
  const en = lang === 'en';
  if (!load && !temp && !counts && !billing && !tags) return null;
  return (
    <div class="sg-card-ext">
      {(load || temp || counts || billing) && (
        <div class="sg-card-stats">
          <dl class="tabular-num">
            {load && (
              <div>
                <StatLabel icon="chart" text={en ? 'Load' : '负载'} />
                <dd data-m-load>{node.load.toFixed(2)}</dd>
              </div>
            )}
            {temp && (
              <div>
                <StatLabel icon="temperature" text={en ? 'Temp' : '温度'} />
                <dd data-m-temp style={{ color: tempValueColor(node.temp) }}>{node.temp.toFixed(1)}°C</dd>
              </div>
            )}
            {counts && node.proc !== undefined && <CountStat icon="process" label={en ? 'Proc' : '进程'} value={node.proc} />}
            {counts && node.tcp !== undefined && <CountStat icon="tcp" label="TCP" value={node.tcp} />}
            {counts && node.udp !== undefined && <CountStat icon="udp" label="UDP" value={node.udp} />}
            {billing && !counts && <BillingFields node={node} lang={lang} inline={false} />}
          </dl>
        </div>
      )}
      {(tags || inlineBilling) && (
        <div class="sg-card-foot">
          {tags && (
            <div class="sg-card-tags">
              {node.tags.slice(0, maxTags).map((tag) => <Tag key={tag} class="sg-card-tag">{tag}</Tag>)}
              {node.tags.length > maxTags && (
                <span class="sg-card-tag-more tabular-num" title={node.tags.slice(maxTags).join(' · ')}>
                  +{node.tags.length - maxTags}
                </span>
              )}
            </div>
          )}
          {inlineBilling && (
            <dl class="sg-card-charges tabular-num">
              <BillingFields node={node} lang={lang} inline />
            </dl>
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
        const showTotal = settings.show_total_traffic;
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

            <CardExt node={node} settings={settings} loggedIn={loggedIn} maxTags={maxTags} lang={lang} />
          </article>
        );
      })}
    </div>
  );
}
