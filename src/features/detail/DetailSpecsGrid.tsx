import { formatCapacity, formatPriceLabel, formatTrafficGB, formatUptime } from '../../core/format';
import { bilingual } from '../../core/i18n';
import type { LangCode, NormalizedNode } from '../../core/types';
import { Icon } from '../../ui/icons';
import { DetailWellCard, Tag } from '../../ui/primitives';

export interface DetailSpecsGridProps {
  readonly node: NormalizedNode;
  readonly loggedIn: boolean;
  readonly lang: LangCode;
}

interface ValueProps { readonly label: string; readonly value: string }

function SpecRow({ label, value }: ValueProps) {
  return <div class="sg-spec-row flex items-center justify-between gap-3 px-2 py-1.5 text-xs"><span class="shrink-0 text-muted-foreground">{label}</span><span class="mono-num min-w-0 truncate text-right font-medium">{value}</span></div>;
}

function Kpi({ label, value }: ValueProps) {
  return <div class="border rounded-md p-2.5"><div class="text-[11px] text-muted-foreground">{label}</div><div class="mono-num mt-1 text-sm font-semibold">{value}</div></div>;
}

export function DetailSpecsGrid({ node, loggedIn, lang }: DetailSpecsGridProps) {
  const uptime = node.online === null ? '—' : node.online
    ? formatUptime(node.uptimeSec) : bilingual(lang, '离线', 'Offline');
  const ramPercent = node.online && node.ramTotal > 0 ? `${(node.ramUsed / node.ramTotal * 100).toFixed(1)}%` : '—';
  const disk = node.hasTelemetry && node.diskTotal > 0
    ? `${formatCapacity(node.diskUsed)} / ${formatCapacity(node.diskTotal)} GB` : '—';
  const hasQuota = node.trafficLimitTB > 0;
  const quotaPercent = hasQuota ? Math.min(100, node.trafficUsedTB / node.trafficLimitTB * 100) : 0;
  const quota = hasQuota ? `${node.trafficUsedTB.toFixed(2)} / ${formatCapacity(node.trafficLimitTB)} TB`
    : formatTrafficGB(node.totalUpGB + node.totalDownGB);
  const cores = node.physicalCores > 0
    ? bilingual(lang, `${node.cores} 逻辑 / ${node.physicalCores} 物理`, `${node.cores} Logical / ${node.physicalCores} Physical`)
    : bilingual(lang, `${node.cores} 核`, `${node.cores} Cores`);
  const load = node.online ? `${node.load.toFixed(2)} / ${node.load5.toFixed(2)} / ${node.load15.toFixed(2)}` : '—';
  const hasBilling = loggedIn
    && (Boolean(node.billingAmount || node.price || node.expiredDate) || node.expireDays !== null);
  const cycle = node.billingCycleDays >= 360
    ? bilingual(lang, `年付 · ${node.billingCycleDays} 天`, `Yearly · ${node.billingCycleDays}d`)
    : node.billingCycleDays >= 85
      ? bilingual(lang, `季付 · ${node.billingCycleDays} 天`, `Quarterly · ${node.billingCycleDays}d`)
      : bilingual(lang, `月付 · ${node.billingCycleDays} 天`, `Monthly · ${node.billingCycleDays}d`);
  const remaining = node.expireDays === null ? '' : node.expireDays <= 0
    ? bilingual(lang, '已到期', 'Expired') : bilingual(lang, `剩 ${node.expireDays} 天`, `${node.expireDays}d left`);

  return (
    <div class="mt-3.5 space-y-3">
      <div id="detail-kpis" class="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Kpi label={bilingual(lang, '在线时长', 'Uptime')} value={uptime} />
        <Kpi label="CPU" value={node.online ? `${node.cpu.toFixed(1)}%` : '—'} />
        <Kpi label="RAM" value={ramPercent} />
        <Kpi label="Disk" value={disk} />
      </div>
      <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
        <DetailWellCard title={bilingual(lang, '实时指标', 'Live Metrics')} icon={<Icon name="activity" class="sg-panel-title-icon" />} meta={<span class="mono-num text-[10px] text-(--sg-subtle-fg)">{node.arch}</span>}>
          <SpecRow label={bilingual(lang, '负载 1m / 5m / 15m', 'Load 1m / 5m / 15m')} value={load} />
          <SpecRow label={bilingual(lang, '网络 上行 / 下行', 'Network Up / Down')} value={node.online ? `${node.netOut.toFixed(1)} / ${node.netIn.toFixed(1)} MiB/s` : '—'} />
          <SpecRow label="TCP / UDP / Proc" value={`${node.tcp} / ${node.udp} / ${node.proc}`} />
          {node.temp > 0 && <SpecRow label={bilingual(lang, '温度', 'Temperature')} value={node.online ? `${node.temp.toFixed(1)}°C` : '—'} />}
        </DetailWellCard>
        <DetailWellCard title={bilingual(lang, '流量配额', 'Traffic Quota')} icon={<Icon name="traffic" class="sg-panel-title-icon" />} meta={hasQuota ? <span class="mono-num text-[10px] text-(--sg-subtle-fg)">{Math.round(quotaPercent)}%</span> : undefined}>
          <SpecRow label={hasQuota ? bilingual(lang, '本周期', 'Current cycle') : bilingual(lang, '累计流量', 'Total traffic')} value={quota} />
          <SpecRow label={bilingual(lang, '累计上行', 'Total upload')} value={formatTrafficGB(node.totalUpGB)} />
          <SpecRow label={bilingual(lang, '累计下行', 'Total download')} value={formatTrafficGB(node.totalDownGB)} />
        </DetailWellCard>
      </div>
      <DetailWellCard title={bilingual(lang, '系统信息', 'System Info')} icon={<Icon name="cpu" class="sg-panel-title-icon" />} meta={<span class="mono-num text-[10px] text-(--sg-subtle-fg)">{node.arch}</span>} bodyClass="grid gap-0.5 md:grid-cols-2">
        {node.cpu_name && <SpecRow label={bilingual(lang, '处理器', 'Processor')} value={node.cpu_name} />}
        <SpecRow label={bilingual(lang, '核心', 'Cores')} value={cores} />
        {node.os && <SpecRow label={bilingual(lang, '操作系统', 'OS')} value={node.os} />}
        {node.kernel && <SpecRow label={bilingual(lang, '内核', 'Kernel')} value={node.kernel} />}
        {(node.arch || node.virt) && <SpecRow label={bilingual(lang, '架构 / 虚拟化', 'Arch / Virt')} value={[node.arch, node.virt].filter(Boolean).join(' / ')} />}
        {node.gpuName && node.gpuName !== 'None' && <SpecRow label="GPU" value={node.gpuName} />}
        <SpecRow label={node.swapTotalGB > 0 ? bilingual(lang, '内存 / 交换', 'RAM / Swap') : bilingual(lang, '内存', 'RAM')} value={`${node.ramTotal > 0 ? `${formatCapacity(node.ramTotal)} GB` : '—'}${node.swapTotalGB > 0 ? ` / ${formatCapacity(node.swapTotalGB)} GB` : ''}`} />
        <div class="sg-spec-row flex items-center justify-between gap-3 px-2 py-1.5 text-xs"><span class="shrink-0 text-muted-foreground">{bilingual(lang, '分组 / 标签', 'Group / Tags')}</span><span class="flex min-w-0 flex-wrap items-center justify-end gap-1"><span>{node.group || '—'}</span>{node.tags.map((tag) => <Tag key={tag}>{tag}</Tag>)}</span></div>
      </DetailWellCard>
      {hasBilling && <DetailWellCard title={bilingual(lang, '续费信息', 'Billing & Renewal')} icon={<Icon name="credit-card" class="sg-panel-title-icon" />} meta={node.region && <span class="mono-num text-[10px] text-(--sg-subtle-fg)">{node.region}</span>} bodyClass="grid grid-cols-2 gap-x-4 gap-y-3 px-3 py-2.5 sm:grid-cols-4">
        <Kpi label={bilingual(lang, '续费周期', 'Cycle')} value={cycle} />
        <Kpi label={bilingual(lang, '到期日', 'Expires')} value={[node.expiredDate || '—', remaining].filter(Boolean).join(' · ')} />
        <Kpi label={bilingual(lang, '续费金额', 'Amount')} value={formatPriceLabel(node.billingAmount || node.price, lang) || '—'} />
        <Kpi label={bilingual(lang, '自动续期标记', 'Auto-Renewal')} value={node.autoRenewal ? bilingual(lang, '已标记', 'Enabled') : bilingual(lang, '未标记', 'Manual')} />
      </DetailWellCard>}
    </div>
  );
}

export default DetailSpecsGrid;
