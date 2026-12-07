import { formatPriceLabel } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import type {
  ConnectionStatus,
  EventFilter,
  LangCode,
  NormalizedNode,
  TelemetryEventItem,
} from '../../core/types';
import { FlagBadge } from '../../data/flags';
import { Icon } from '../../ui/icons';
import { SegmentedTabs } from '../../ui/primitives';

export interface EventFeedPanelProps {
  readonly nodes: readonly NormalizedNode[];
  readonly events: readonly TelemetryEventItem[];
  readonly filter: EventFilter;
  readonly loggedIn: boolean;
  readonly privateSite: boolean;
  readonly connection: ConnectionStatus;
  readonly lang: LangCode;
  readonly onFilterChange: (filter: EventFilter) => void;
  readonly onSelectNode: (nodeId: string, invoker: HTMLElement) => void;
  readonly class?: string;
  readonly innerClass?: string;
}

function fixed(value: number | undefined, digits: number): string {
  return Number.isFinite(value) ? value!.toFixed(digits) : '—';
}

export function formatTelemetryEvent(item: TelemetryEventItem, lang: LangCode): string {
  const en = lang === 'en';
  switch (item.type) {
    case 'offline':
      return en ? 'Node offline · No heartbeat' : '节点离线 · 心跳中断';
    case 'high_cpu':
      return en
        ? `High CPU ${fixed(item.cpu, 1)}% · Load ${fixed(item.load, 2)}`
        : `CPU ${fixed(item.cpu, 1)}% 高载 · Load ${fixed(item.load, 2)}`;
    case 'recovered':
      return en
        ? `CPU settled at ${fixed(item.cpu, 1)}% · Back to normal`
        : `CPU 回落至 ${fixed(item.cpu, 1)}% · 已恢复正常`;
    case 'quota':
      return en
        ? `Monthly traffic at ${fixed(item.pct, 0)}% (${fixed(item.used, 2)}/${fixed(item.limit, 1)} TB)`
        : `月流量已用 ${fixed(item.pct, 0)}%（${fixed(item.used, 2)}/${fixed(item.limit, 1)} TB）`;
    case 'expiring': {
      const days = item.days ?? 0;
      return en
        ? `Expires in ${days} ${days === 1 ? 'day' : 'days'} · ${formatPriceLabel(item.price, lang)}`
        : `距到期仅剩 ${days} 天 · ${item.price ?? ''}`;
    }
    case 'online':
      return en ? 'Node reconnected · Online' : '节点重连 · 已恢复在线';
    case 'reboot':
      return en ? 'System reboot detected' : '检测到节点系统重启';
  }
}

function severityColor(severity: TelemetryEventItem['severity']): string {
  if (severity === 'danger') return 'var(--sg-danger)';
  if (severity === 'warn') return 'var(--sg-warn)';
  return 'var(--sg-success)';
}

export function dashboardConnectionMessage(connection: ConnectionStatus, lang: LangCode, privateSite: boolean, hasNodes: boolean): string {
  if (privateSite) return bilingual(lang, '登录后查看节点', 'Sign in to view nodes');
  if (connection === 'paused') return bilingual(lang, '实时刷新已暂停', 'Live refresh paused');
  if (connection === 'connecting') return bilingual(lang, '正在连接 Komari…', 'Connecting to Komari…');
  if (hasNodes) return bilingual(lang, '连接中断 · 显示上次数据', 'Connection lost · Showing last data');
  return bilingual(lang, '未连接到 Komari', 'Not connected to Komari');
}

export function EventFeedPanel({
  nodes,
  events,
  filter,
  loggedIn,
  privateSite,
  connection,
  lang,
  onFilterChange,
  onSelectNode,
  class: className = 'glass-panel relative flex min-h-0 flex-col overflow-hidden rounded-lg',
  innerClass = 'flex min-h-0 flex-1 flex-col',
}: EventFeedPanelProps) {
  const eligible = privateSite ? [] : loggedIn === true ? events : events.filter((item) => item.type !== 'expiring');
  const visible = filter === 'alert' ? eligible.filter((item) => item.isAlert) : eligible;
  const alertCount = eligible.filter((item) => item.isAlert).length;
  const showConnection = !privateSite && (connection === 'disconnected' || connection === 'stale'
    || (nodes.length > 0 && connection === 'connecting'));
  const status = dashboardConnectionMessage(connection, lang, privateSite, nodes.length > 0);
  const regionByNode = new Map(nodes.map((node) => [node.uuid, node.region]));

  return <div id="event-feed-panel" data-slot="panel" class={className}>
    <div id="event-feed-inner" class={innerClass}>
      <div class="sg-panel-header shrink-0 px-4 pt-3.5 pb-0.5">
        <div class="flex min-w-0 items-center gap-2">
          <h2 class="sg-panel-title">
            <Icon name="radio" class="sg-panel-title-icon"/>
            <span id="event-feed-title" class="truncate">{t(lang, 'eventsTitle')}</span>
          </h2>
          <span id="event-feed-alert-badge" class={`mono-num ${alertCount > 0 ? 'inline-flex' : 'hidden'} shrink-0 items-center gap-1 text-[11px]`}
            style={{ color: 'var(--muted-foreground)' }} aria-label={bilingual(lang, `${alertCount} 条异常`, `${alertCount} alerts`)}>
            <span class="h-[6px] w-[6px] rounded-[1.5px]" style={{ background: 'var(--sg-danger)' }}/>
            <span id="event-feed-alert-num">{alertCount || ''}</span>
          </span>
        </div>
        <SegmentedTabs<EventFilter> id="event-filters" ariaLabelledBy="event-feed-title"
          class="inline-flex h-9 shrink-0" optionAttribute="data-evfilter" selected={filter}
          options={[
            { value: 'all', label: t(lang, 'eventsAll'), icon: <Icon name="list" class="h-3.5 w-3.5 shrink-0"/> },
            { value: 'alert', label: t(lang, 'eventsAlerts'), icon: <Icon name="alert-triangle" class="h-3.5 w-3.5 shrink-0"/> },
          ]}
          onSelect={onFilterChange}/>
      </div>
      <p id="event-connection-status" role="status" class="h-5 shrink-0 truncate px-4 text-[11px] leading-5"
        style={{ color: 'var(--sg-warn)' }} title={showConnection ? status : undefined}
        data-tooltip={showConnection ? status : undefined}>{showConnection ? status : ''}</p>
      <div id="event-feed-list" class="sg-scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-2.5">
        {visible.length > 0 ? visible.map((item) => <button key={item.id} type="button"
          data-event-node={item.nodeUuid}
          class="sg-event-row flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-left"
          onClick={(event) => onSelectNode(item.nodeUuid, event.currentTarget)}>
          <span class="mt-[5px] h-[6px] w-[6px] shrink-0 rounded-[1.5px]"
            style={{ background: severityColor(item.severity) }}/>
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2">
              <span class="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium">
                <FlagBadge region={item.region || regionByNode.get(item.nodeUuid)} size="sm"/>
                <span class="truncate" style={{ color: 'var(--foreground)' }}>{item.nodeName}</span>
              </span>
              <span class="mono-num shrink-0 text-[10px]" style={{ color: 'var(--sg-subtle-fg)' }}>
                {item.timeStr}
              </span>
            </div>
            <div class="mt-0.5 truncate text-[10.5px] mono-num"
              style={{ color: 'var(--muted-foreground)' }}>{formatTelemetryEvent(item, lang)}</div>
          </div>
        </button>) : !showConnection && <div
          class="flex h-full min-h-[140px] flex-col items-center justify-center gap-2 text-center text-[11.5px]"
          style={{ color: 'var(--muted-foreground)' }}>
          <span class="h-[6px] w-[6px] rounded-[1.5px]" style={{
            background: connection === 'live' ? 'var(--sg-success)' : connection === 'paused'
              ? 'var(--sg-subtle-fg)' : 'var(--sg-warn)',
          }}/>
          <span>{!privateSite && connection === 'live'
            ? t(lang, filter === 'alert' ? 'eventsEmptyAlerts' : 'eventsHealthy')
            : status}</span>
        </div>}
      </div>
    </div>
  </div>;
}
