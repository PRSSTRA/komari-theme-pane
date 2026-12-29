import { getVisibleAlertEvents } from '../../core/events';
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

export interface ProbeEventsSectionProps {
  readonly nodes: readonly NormalizedNode[];
  readonly events: readonly TelemetryEventItem[];
  readonly filter: EventFilter;
  readonly loggedIn: boolean;
  readonly privateSite: boolean;
  readonly connection: ConnectionStatus;
  readonly lang: LangCode;
  readonly onFilterChange: (filter: EventFilter) => void;
  readonly onSelectEvent: (nodeId: string, invoker: HTMLElement) => void;
}

const fixed = (value: number | undefined, digits: number): string =>
  Number.isFinite(value) ? value!.toFixed(digits) : '—';

export function formatTelemetryEvent(item: TelemetryEventItem, lang: LangCode): string {
  const en = lang === 'en';
  switch (item.type) {
    case 'offline': return en ? 'Node offline · No heartbeat' : '节点离线 · 心跳中断';
    case 'high_cpu': return en
      ? `High CPU ${fixed(item.cpu, 1)}% · Load ${fixed(item.load, 2)}`
      : `CPU ${fixed(item.cpu, 1)}% 高载 · 负载 ${fixed(item.load, 2)}`;
    case 'recovered': return en
      ? `CPU settled at ${fixed(item.cpu, 1)}% · Back to normal`
      : `CPU 回落至 ${fixed(item.cpu, 1)}% · 已恢复正常`;
    case 'quota': return en
      ? `Monthly traffic at ${fixed(item.pct, 0)}% (${fixed(item.used, 2)}/${fixed(item.limit, 1)} TB)`
      : `月流量已用 ${fixed(item.pct, 0)}%（${fixed(item.used, 2)}/${fixed(item.limit, 1)} TB）`;
    case 'expiring': {
      const days = item.days ?? 0;
      return en
        ? `Expires in ${days} ${days === 1 ? 'day' : 'days'} · ${formatPriceLabel(item.price, lang)}`
        : `距到期仅剩 ${days} 天 · ${item.price ?? ''}`;
    }
    case 'online': return en ? 'Node reconnected · Online' : '节点重连 · 已恢复在线';
    case 'reboot': return en ? 'System reboot detected' : '检测到节点系统重启';
  }
}

function severityColor(severity: TelemetryEventItem['severity']): string {
  return severity === 'danger' ? 'var(--sg-danger)' : severity === 'warn' ? 'var(--sg-warn)' : 'var(--sg-success)';
}

export function dashboardConnectionMessage(
  connection: ConnectionStatus,
  lang: LangCode,
  privateSite: boolean,
  hasNodes: boolean,
): string {
  if (privateSite) return bilingual(lang, '登录后查看节点', 'Sign in to view nodes');
  if (connection === 'paused') return bilingual(lang, '实时刷新已暂停', 'Live refresh paused');
  if (connection === 'connecting') return bilingual(lang, '正在连接 Komari…', 'Connecting to Komari…');
  if (hasNodes) return bilingual(lang, '连接中断 · 显示上次数据', 'Connection lost · Showing last data');
  return bilingual(lang, '未连接到 Komari', 'Not connected to Komari');
}

export function ProbeEventsSection({
  nodes,
  events,
  filter,
  loggedIn,
  privateSite,
  connection,
  lang,
  onFilterChange,
  onSelectEvent,
}: ProbeEventsSectionProps) {
  const eligible = privateSite ? [] : loggedIn ? events : events.filter((item) => item.type !== 'expiring');
  const alerts = getVisibleAlertEvents(events, loggedIn, privateSite);
  const visible = filter === 'alert' ? alerts : eligible;
  const alertCount = alerts.length;
  const alertSeverity = alerts.some((item) => item.severity === 'danger') ? 'danger' : 'warn';
  const showConnection = !privateSite && (
    connection === 'disconnected'
    || connection === 'stale'
    || (nodes.length > 0 && connection === 'connecting')
  );
  const statusText = dashboardConnectionMessage(connection, lang, privateSite, nodes.length > 0);
  const regionByNode = new Map(nodes.map((node) => [node.uuid, node.region]));

  let badgeLabel: string;
  let badgeTone: 'danger' | 'warn' | 'success' | 'muted';
  if (alertCount > 0) {
    badgeLabel = bilingual(lang, `${alertCount} 项异常`, `${alertCount} ${alertCount === 1 ? 'alert' : 'alerts'}`);
    badgeTone = alertSeverity;
  } else if (connection === 'disconnected' || connection === 'stale') {
    badgeLabel = bilingual(lang, '连接中断', 'Disconnected');
    badgeTone = 'danger';
  } else if (connection === 'connecting') {
    badgeLabel = bilingual(lang, '重连中', 'Reconnecting');
    badgeTone = 'warn';
  } else if (connection === 'paused') {
    badgeLabel = bilingual(lang, '已暂停', 'Paused');
    badgeTone = 'muted';
  } else {
    badgeLabel = bilingual(lang, '运行平稳', 'All clear');
    badgeTone = 'success';
  }

  return (
    <section id="probe-events-section" aria-labelledby="event-feed-title" class="sg-probe-events">
      <div class="sg-probe-events-head">
        <div class="flex min-w-0 items-center gap-2">
          <h3 id="event-feed-title" class="truncate text-xs font-semibold tracking-[-0.005em] text-foreground">
            {t(lang, 'eventsTitle')}
          </h3>
          <span
            id="probe-events-status-badge"
            class="sg-probe-events-badge tabular-num"
            data-tone={badgeTone}
          >
            {badgeLabel}
          </span>
        </div>
        {eligible.length > 0 && (
          <SegmentedTabs<EventFilter>
            id="event-filters"
            ariaLabelledBy="event-feed-title"
            class="inline-flex h-7 shrink-0"
            optionAttribute="data-evfilter"
            selected={filter}
            options={[
              { value: 'alert', label: t(lang, 'eventsAlerts') },
              { value: 'all', label: t(lang, 'eventsAll') },
            ]}
            onSelect={onFilterChange}
          />
        )}
      </div>

      {showConnection && (
        <p id="event-connection-status" role="status" class="sg-probe-events-notice">
          {statusText}
        </p>
      )}

      {visible.length > 0 ? (
        <div id="event-feed-list" class="sg-scroll-thin sg-probe-event-list">
          {visible.map((item) => (
            <button
              key={item.id}
              type="button"
              data-event-node={item.nodeUuid}
              class="sg-probe-event-item rounded-md"
              onClick={(event) => onSelectEvent(item.nodeUuid, event.currentTarget)}
            >
              <span class="sg-dot-6 mt-1" style={{ background: severityColor(item.severity) }} aria-hidden="true" />
              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="flex min-w-0 items-center gap-2 text-xs font-semibold leading-[1.35] text-foreground">
                    <FlagBadge region={item.region || regionByNode.get(item.nodeUuid)} size="sm" />
                    <span class="truncate">{item.nodeName}</span>
                  </span>
                  <span class="tabular-num shrink-0 text-[11px] leading-[1.35]" style={{ color: 'var(--sg-subtle-fg)' }}>
                    {item.timeStr}
                  </span>
                </div>
                <div class="mt-1 sg-probe-event-detail tabular-num text-muted-foreground">
                  {formatTelemetryEvent(item, lang)}
                </div>
              </div>
              <Icon name="chevron-down" class="sg-probe-event-arrow h-3 w-3 shrink-0 -rotate-90" />
            </button>
          ))}
        </div>
      ) : !showConnection && (
        <div class="sg-probe-events-calm">
          <span
            class="sg-dot-6"
            style={{
              background: connection === 'live'
                ? 'var(--sg-success)'
                : connection === 'paused'
                  ? 'var(--sg-subtle-fg)'
                  : 'var(--sg-warn)',
            }}
            aria-hidden="true"
          />
          <span class="truncate">
            {eligible.length > 0 && filter === 'alert'
              ? t(lang, 'eventsEmptyAlerts')
              : connection === 'live'
                ? t(lang, 'eventsHealthy')
                : statusText}
          </span>
        </div>
      )}
    </section>
  );
}
