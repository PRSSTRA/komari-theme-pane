import type { ComponentChildren } from 'preact';
import { formatCapacity, formatPriceLabel, formatTrafficGB, formatUptime } from '../../core/format';
import { bilingual } from '../../core/i18n';
import { formatNodeGroupsLabel } from '../../core/nodes';
import { quotaUsedTB } from '../../core/quota';
import type { LangCode, NormalizedNode } from '../../core/types';
import { Icon } from '../../ui/icons';
import { DetailWellCard, Tag } from '../../ui/primitives';

interface ReadoutProps {
  readonly node: NormalizedNode;
  readonly lang: LangCode;
}

interface ReadoutValue {
  readonly label: ComponentChildren;
  readonly value: ComponentChildren;
}

function SpecRow({ label, value, alignTop = false }: ReadoutValue & { readonly alignTop?: boolean }) {
  return (
    <div class={`sg-spec-row mx-2 flex ${alignTop ? 'items-start' : 'items-baseline'} justify-between gap-3 px-3 py-1.5 text-xs`}>
      <span class={`shrink-0 text-muted-foreground ${alignTop ? 'pt-0.5' : ''}`}>{label}</span>
      <span class="min-w-0 text-right font-medium text-foreground">{value}</span>
    </div>
  );
}

function Kpi({ label, value, labelClass = '', muted, tabular = true }: ReadoutValue & { readonly labelClass?: string; readonly muted?: boolean; readonly tabular?: boolean }) {
  return (
    <div class="min-w-0">
      <div class={`text-[11px] leading-[1.35] text-muted-foreground ${labelClass}`}>{label}</div>
      <div class={`mt-1 whitespace-nowrap text-sm font-semibold leading-[1.3]${tabular ? ' tabular-num' : ''}${muted ? ' text-muted-foreground' : ''}`}>{value}</div>
    </div>
  );
}

export function DetailKpis({ node, lang }: ReadoutProps) {
  const uptime = node.online === null ? '—' : node.online
    ? formatUptime(node.uptimeSec) : bilingual(lang, '离线', 'Offline');
  const disk = node.hasTelemetry && node.diskTotal > 0
    ? `${formatCapacity(node.diskUsed)} / ${formatCapacity(node.diskTotal)} GB` : '—';
  const hasQuota = node.trafficLimitTB > 0;
  const used = quotaUsedTB(node);
  const quotaPercent = hasQuota && used !== undefined ? Math.min(100, used / node.trafficLimitTB * 100) : 0;
  const quotaTone = quotaPercent >= 95 ? 'text-(--sg-danger)'
    : quotaPercent >= 85 ? 'text-(--sg-warn)' : 'text-(--sg-subtle-fg)';
  return (
    <div id="detail-kpis" class="mt-3 grid grid-cols-2 gap-3 py-0.5 sm:grid-cols-4 sm:gap-4">
      <Kpi label={bilingual(lang, '在线时长', 'Uptime')} value={uptime} muted={!node.online} tabular={node.online === true} />
      <Kpi labelClass="flex items-center gap-2" label={<>
        <span>{hasQuota ? bilingual(lang, '月流量配额', 'Monthly Quota') : bilingual(lang, '累计流量', 'Total Traffic')}</span>
        {hasQuota && <span class={`tabular-num text-[11px] ${quotaTone}`}>{used === undefined ? '—' : `${Math.round(quotaPercent)}%`}</span>}
      </>} value={hasQuota ? `${used?.toFixed(2) ?? '—'} / ${node.trafficLimitTB} TB` : formatTrafficGB(node.totalUpGB + node.totalDownGB)} />
      <Kpi label={bilingual(lang, '磁盘', 'Disk')} value={disk} />
      <Kpi label={bilingual(lang, 'TCP / UDP / 进程', 'TCP / UDP / Proc')} value={`${node.tcp ?? '—'} / ${node.udp ?? '—'} / ${node.proc ?? '—'}`} />
    </div>
  );
}

export function DetailSystemCard({ node, lang, temperatureRow }: ReadoutProps & { readonly temperatureRow: boolean }) {
  const cores = node.physicalCores > 0
    ? bilingual(lang, `${node.cores} 逻辑 / ${node.physicalCores} 物理`, `${node.cores} Logical / ${node.physicalCores} Physical`)
    : bilingual(lang, `${node.cores} 核`, `${node.cores} Cores`);
  const archLabel = node.arch && node.virt ? bilingual(lang, '架构 / 虚拟化', 'Arch / Virt')
    : node.arch ? bilingual(lang, '架构', 'Arch') : bilingual(lang, '虚拟化', 'Virtualization');
  const load = node.online ? `${node.load.toFixed(2)} / ${node.load5.toFixed(2)} / ${node.load15.toFixed(2)}` : '—';
  const memory = node.ramTotal > 0 ? `${formatCapacity(node.ramTotal)} GB` : '—';
  const swap = node.swapTotalGB > 0 ? ` / ${formatCapacity(node.swapTotalGB)} GB` : '';
  const temperatureLabel = bilingual(lang, '温度', 'Temp');
  const temperature = node.online && node.temp > 0 ? `${node.temp.toFixed(1)}°C` : '—';
  // A sensor discovered after bootstrap stays visible without adding a row to the paired grid.
  const lateTemperature = !temperatureRow && node.temp > 0;
  return (
    <DetailWellCard
      class="sg-detail-system"
      title={bilingual(lang, '系统信息', 'System Info')}
      icon={<Icon name="cpu" class="sg-panel-title-icon" stroke-width={1.85} />}
      meta={lateTemperature ? (
        <span class="flex flex-wrap justify-end gap-x-2 text-[11px] text-(--sg-subtle-fg)">
          {node.arch && <span class="mono-num">{node.arch}</span>}
          <span class="whitespace-nowrap">{temperatureLabel} <span class="tabular-num text-foreground">{temperature}</span></span>
        </span>
      ) : node.arch && <span class="mono-num text-[11px] text-(--sg-subtle-fg)">{node.arch}</span>}
      bodyClass="flex flex-1 flex-col justify-center gap-1 py-1.5"
    >
      {node.cpu_name && <SpecRow label={bilingual(lang, '处理器', 'Processor')} value={<span class="block truncate" title={node.cpu_name}>{node.cpu_name}</span>} />}
      <SpecRow label={bilingual(lang, '核心', 'Cores')} value={<span class="tabular-num">{cores}</span>} />
      {node.os && <SpecRow label={bilingual(lang, '操作系统', 'OS')} value={<span class="block truncate" title={node.os}>{node.os}</span>} />}
      {node.kernel && <SpecRow label={bilingual(lang, '内核', 'Kernel')} value={<span class="block truncate mono-num" title={node.kernel}>{node.kernel}</span>} />}
      {(node.arch || node.virt) && <SpecRow label={archLabel} value={<span class="block truncate mono-num" title={[node.arch, node.virt].filter(Boolean).join(' / ')}>{[node.arch, node.virt].filter(Boolean).join(' / ')}</span>} />}
      {node.gpuName && node.gpuName !== 'None' && <SpecRow label="GPU" value={<span class="block truncate mono-num" title={node.gpuName}>{node.gpuName}</span>} />}
      <SpecRow label={swap ? bilingual(lang, '内存 / 交换', 'RAM / Swap') : bilingual(lang, '内存', 'RAM')} value={<span class="tabular-num whitespace-nowrap">{memory}{swap}</span>} />
      <SpecRow label={bilingual(lang, '负载 1m / 5m / 15m', 'Load 1m / 5m / 15m')} value={<span class="tabular-num whitespace-nowrap">{load}</span>} />
      {temperatureRow && <SpecRow label={temperatureLabel} value={<span class="tabular-num whitespace-nowrap">{temperature}</span>} />}
      <SpecRow
        alignTop={node.tags.length > 0}
        label={node.tags.length ? bilingual(lang, '分组 / 标签', 'Group / Tags') : bilingual(lang, '分组', 'Group')}
        value={<span class="inline-flex flex-wrap items-center justify-end gap-1"><span>{formatNodeGroupsLabel(node, lang)}</span>{node.tags.map((tag) => <Tag key={tag}>{tag}</Tag>)}</span>}
      />
    </DetailWellCard>
  );
}

function BillingField({ label, value, valueClass = 'tabular-num text-foreground' }: ReadoutValue & { readonly valueClass?: string }) {
  return (
    <div class="min-w-0">
      <div class="text-[11px] leading-[1.35] text-muted-foreground">{label}</div>
      <div class={`mt-1 text-xs font-medium leading-[1.4] ${valueClass}`}>{value}</div>
    </div>
  );
}

export function DetailBillingCard({ node, lang }: ReadoutProps) {
  const amount = node.billingAmount || node.price;
  const days = node.expireDays;
  if (!amount && days === null) return null;

  const cycle = node.billingCycleDays >= 360
    ? bilingual(lang, `年付 · ${node.billingCycleDays} 天`, `Yearly · ${node.billingCycleDays}d`)
    : node.billingCycleDays >= 85
      ? bilingual(lang, `季付 · ${node.billingCycleDays} 天`, `Quarterly · ${node.billingCycleDays}d`)
      : bilingual(lang, `月付 · ${node.billingCycleDays} 天`, `Monthly · ${node.billingCycleDays}d`);
  const remaining = days === null ? '' : days <= 0
    ? bilingual(lang, '已到期', 'Expired') : bilingual(lang, `剩 ${days} 天`, `${days}d left`);
  const expireTone = days !== null && days <= 0 ? 'text-(--sg-danger)'
    : days !== null && days <= 7 ? 'text-(--sg-warn)' : 'text-(--sg-subtle-fg)';
  return (
    <DetailWellCard
      class="mt-3"
      title={bilingual(lang, '续费信息', 'Billing & Renewal')}
      icon={<Icon name="credit-card" class="sg-panel-title-icon" stroke-width={1.85} />}
      meta={node.region && <span class="mono-num text-[11px] text-(--sg-subtle-fg)">{node.region}</span>}
      bodyClass="grid grid-cols-2 gap-x-4 gap-y-2.5 px-4 py-2.5 sm:grid-cols-4"
    >
      <BillingField label={bilingual(lang, '续费周期', 'Cycle')} value={cycle} />
      <BillingField label={bilingual(lang, '到期日', 'Expires')} valueClass="flex flex-wrap items-baseline gap-x-2 text-foreground" value={<>
        <span class="tabular-num whitespace-nowrap">{node.expiredDate || '—'}</span>
        {remaining && <span class={`tabular-num text-[11px] font-normal ${expireTone}`}>{remaining}</span>}
      </>} />
      <BillingField label={bilingual(lang, '续费金额', 'Amount')} value={formatPriceLabel(amount, lang) || '—'} />
      <BillingField label={bilingual(lang, '自动续期标记', 'Auto-Renewal')} valueClass={`inline-flex items-center gap-2 ${node.autoRenewal ? 'text-foreground' : 'text-muted-foreground'}`} value={<>
        <span aria-hidden="true" class={`h-[6px] w-[6px] shrink-0 rounded-[1.5px] ${node.autoRenewal ? 'bg-(--sg-success)' : 'bg-(--sg-subtle-fg)'}`} />
        <span>{node.autoRenewal ? bilingual(lang, '已标记', 'Enabled') : bilingual(lang, '未标记', 'Manual')}</span>
      </>} />
    </DetailWellCard>
  );
}
