import { useEffect, useRef } from 'preact/hooks';
import { getVisibleAlertEvents } from '../../core/events';
import { formatPriceLabel } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import { activePopover, dismissPopover, togglePopover } from '../../core/store';
import type {
  ConnectionStatus, EventFilter, LangCode, NormalizedNode, TelemetryEventItem,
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
  readonly variant?: 'panel' | 'capsule';
  readonly onFilterChange: (filter: EventFilter) => void;
  readonly onSelectNode: (nodeId: string, invoker: HTMLElement) => void;
  readonly class?: string;
  readonly innerClass?: string;
}

const fixed = (value: number | undefined, digits: number): string =>
  Number.isFinite(value) ? value!.toFixed(digits) : '—';

function formatTelemetryEvent(item: TelemetryEventItem, lang: LangCode): string {
  const en = lang === 'en';
  switch (item.type) {
    case 'offline': return en ? 'Node offline · No heartbeat' : '节点离线 · 心跳中断';
    case 'high_cpu': return en
      ? `High CPU ${fixed(item.cpu, 1)}% · Load ${fixed(item.load, 2)}`
      : `CPU ${fixed(item.cpu, 1)}% 高载 · Load ${fixed(item.load, 2)}`;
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

const severityColor = (severity: TelemetryEventItem['severity']): string =>
  severity === 'danger' ? 'var(--sg-danger)' : severity === 'warn' ? 'var(--sg-warn)' : 'var(--sg-success)';

export function dashboardConnectionMessage(
  connection: ConnectionStatus, lang: LangCode, privateSite: boolean, hasNodes: boolean,
): string {
  if (privateSite) return bilingual(lang, '登录后查看节点', 'Sign in to view nodes');
  if (connection === 'paused') return bilingual(lang, '实时刷新已暂停', 'Live refresh paused');
  if (connection === 'connecting') return bilingual(lang, '正在连接 Komari…', 'Connecting to Komari…');
  if (hasNodes) return bilingual(lang, '连接中断 · 显示上次数据', 'Connection lost · Showing last data');
  return bilingual(lang, '未连接到 Komari', 'Not connected to Komari');
}

function capsuleSummary(
  alerts: readonly TelemetryEventItem[], nodes: readonly NormalizedNode[],
  connection: ConnectionStatus, privateSite: boolean, lang: LangCode, status: string,
): readonly [string, string, string, boolean] {
  if (privateSite) return [t(lang, 'eventsTitle'), bilingual(lang, '登录后查看', 'Sign in to view'), 'var(--sg-subtle-fg)', false];
  const count = alerts.length;
  if (count > 0) {
    const danger = alerts.some((item) => item.severity === 'danger');
    const offline = alerts.filter((item) => item.type === 'offline').length;
    const other = count - offline;
    const sub = offline && other
      ? bilingual(lang, `${offline} 离线 · ${other} 告警`, `${offline} offline · ${other} warn`)
      : offline
        ? bilingual(lang, `${offline} 个节点离线`, `${offline} ${offline === 1 ? 'node' : 'nodes'} offline`)
        : bilingual(lang, `${other} 项资源告警`, `${other} resource ${other === 1 ? 'alert' : 'alerts'}`);
    return [
      bilingual(lang, `${count} 项异常需关注`, `${count} ${count === 1 ? 'alert' : 'alerts'} active`),
      sub,
      danger ? 'var(--sg-danger)' : 'var(--sg-warn)',
      true,
    ];
  }
  if (connection !== 'live') {
    return [t(lang, 'eventsTitle'), status, connection === 'paused' ? 'var(--sg-subtle-fg)' : 'var(--sg-warn)', false];
  }
  const online = nodes.filter((node) => node.online === true).length;
  return [
    bilingual(lang, '全部平稳', 'All clear'),
    nodes.length > 0 ? bilingual(lang, `${online}/${nodes.length} 节点健康`, `${online}/${nodes.length} healthy`) : t(lang, 'eventsHealthy'),
    'var(--sg-success)',
    false,
  ];
}

export function EventFeedPanel({
  nodes, events, filter, loggedIn, privateSite, connection, lang,
  variant = 'panel', onFilterChange, onSelectNode, class: className,
  innerClass = 'flex min-h-0 flex-1 flex-col',
}: EventFeedPanelProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const capsule = variant === 'capsule';
  const open = capsule && activePopover.value === 'events';

  useEffect(() => {
    if (!open) return;
    const onOutside = (event: Event): void => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        dismissPopover('events', null, event.type === 'pointerdown');
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing
        || rootRef.current?.closest('#sg-stage')?.querySelector('dialog[open]')
        || activePopover.peek() !== 'events') return;
      event.preventDefault();
      dismissPopover('events', triggerRef.current);
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('click', onOutside);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('click', onOutside);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  useEffect(() => () => {
    if (activePopover.peek() === 'events') dismissPopover('events', null);
  }, []);

  const eligible = privateSite ? [] : loggedIn === true ? events : events.filter((item) => item.type !== 'expiring');
  const alerts = getVisibleAlertEvents(events, loggedIn === true, privateSite);
  const visible = filter === 'alert' ? alerts : eligible;
  const alertCount = alerts.length;
  const showConnection = !privateSite && (connection === 'disconnected' || connection === 'stale'
    || (nodes.length > 0 && connection === 'connecting'));
  const status = dashboardConnectionMessage(connection, lang, privateSite, nodes.length > 0);
  const regionByNode = new Map(nodes.map((node) => [node.uuid, node.region]));
  const selectEvent = (nodeId: string, invoker: HTMLElement): void => {
    if (capsule && activePopover.peek() === 'events') activePopover.value = null;
    onSelectNode(nodeId, capsule ? triggerRef.current ?? invoker : invoker);
  };

  const body = <div id="event-feed-inner" class={capsule ? 'flex min-h-0 max-h-[340px] flex-1 flex-col' : innerClass}>
    <div class="sg-panel-header shrink-0 px-4 pt-3.5 pb-0.5">
      <div class="flex min-w-0 items-center gap-2">
        <h2 class="sg-panel-title">
          <Icon name="radio" class="sg-panel-title-icon"/>
          <span id="event-feed-title" class="truncate">{t(lang, 'eventsTitle')}</span>
        </h2>
        <span id="event-feed-alert-badge" class={`mono-num text-muted-foreground ${alertCount > 0 ? 'inline-flex' : 'hidden'} shrink-0 items-center gap-1 text-[11px]`}
          aria-label={bilingual(lang, `${alertCount} 条异常`, `${alertCount} alerts`)}>
          <span class="sg-dot-6" style={{ background: 'var(--sg-danger)' }}/>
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
    <p id="event-connection-status" role="status" class="sg-ev-status"
      title={showConnection ? status : undefined}
      data-tooltip={showConnection ? status : undefined}>{showConnection ? status : ''}</p>
    <div id="event-feed-list" class="sg-scroll-thin sg-ev-list">
      {visible.length > 0 ? visible.map((item) => <button key={item.id} type="button"
        data-event-node={item.nodeUuid} class="sg-event-row rounded-sm"
        onClick={(event) => selectEvent(item.nodeUuid, event.currentTarget)}>
        <span class="sg-dot-6 mt-[5px]" style={{ background: severityColor(item.severity) }}/>
        <div class="min-w-0 flex-1">
          <div class="flex items-center justify-between gap-2">
            <span class="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium">
              <FlagBadge region={item.region || regionByNode.get(item.nodeUuid)} size="sm"/>
              <span class="truncate text-foreground">{item.nodeName}</span>
            </span>
            <span class="mono-num shrink-0 text-[10px]" style={{ color: 'var(--sg-subtle-fg)' }}>{item.timeStr}</span>
          </div>
          <div class="mt-0.5 truncate text-[10.5px] mono-num text-muted-foreground">{formatTelemetryEvent(item, lang)}</div>
        </div>
      </button>) : !showConnection && <div class="sg-ev-empty">
        <span class="sg-dot-6" style={{
          background: connection === 'live' ? 'var(--sg-success)' : connection === 'paused' ? 'var(--sg-subtle-fg)' : 'var(--sg-warn)',
        }}/>
        <span>{!privateSite && connection === 'live' ? t(lang, filter === 'alert' ? 'eventsEmptyAlerts' : 'eventsHealthy') : status}</span>
      </div>}
    </div>
  </div>;

  if (!capsule) {
    return <div id="event-feed-panel" ref={rootRef} data-slot="panel"
      class={className ?? 'glass-panel relative flex min-h-0 flex-col overflow-hidden rounded-lg'}>{body}</div>;
  }

  const [title, sub, dotColor, pulse] = capsuleSummary(alerts, nodes, connection, privateSite, lang, status);
  return <div id="event-feed-panel" ref={rootRef} data-slot="panel" data-event-variant="capsule"
    class={className ?? 'sg-event-capsule-anchor relative'}>
    <button id="event-capsule-trigger" ref={triggerRef} type="button"
      aria-expanded={open} aria-haspopup="dialog" aria-controls="event-feed-popover"
      class="sg-event-capsule bg-popover relative flex items-center rounded-lg text-left"
      onClick={() => togglePopover('events')}>
      <span class="sg-probe-dot sg-dot-6" data-pulse={pulse ? 'true' : undefined} style={{ background: dotColor }}/>
      <span class="min-w-0 flex-1">
        <span id="event-capsule-title" class="sg-event-capsule-title block truncate font-semibold text-foreground">{title}</span>
        <span id="event-capsule-sub" class="sg-event-capsule-sub block truncate mono-num">{sub}</span>
      </span>
      <Icon name="chevron-down" class="sg-event-capsule-chevron h-3.5 w-3.5 shrink-0 text-muted-foreground"/>
    </button>
    <div id="event-feed-popover" role="dialog" aria-labelledby="event-feed-title"
      data-open={String(open)} inert={!open || undefined} class="sg-event-popover bg-popover rounded-lg">
      {body}
    </div>
  </div>;
}
