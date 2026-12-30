import { useEffect, useRef, useState } from 'preact/hooks';
import { formatRefreshBadge } from '../../core/format';
import { bilingual } from '../../core/i18n';
import { REFRESH_PRESET_SECONDS } from '../../core/preferences';
import {
  activePopover, connection, dismissPopover, effectiveSettings, eventFilter, events, lang,
  lastSyncAt, loggedIn, nodes, openDetail, privateSite, refreshNow, setRefreshInterval, telemetrySummary, togglePopover,
} from '../../core/store';
import type { ConnectionStatus } from '../../core/types';
import { Icon } from '../../ui/icons';
import { SegmentedTabs } from '../../ui/primitives';
import { clearTactileError, showTactileError, tactileActivation, TactileButton, vibrateTap } from '../../ui/tactile';
import {
  bindPopoverDismiss, MobilePopoverPortal, useAnchoredMobilePopover,
  useExitPresence, useMobilePopoverMode,
} from './popoverPortal';
import { ProbeEventsSection } from './ProbeEventsSection';

export interface ProbeStatusPopoverProps {
  readonly onSelectNode?: (nodeId: string, invoker?: HTMLElement | null) => void;
}

const FEEDBACK_MS = 1_800;
const PROBE_BUTTON = 'rounded-lg cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';
const dismissProbe = (trigger?: HTMLElement | null) => dismissPopover('probe', trigger);

function parseCustomSeconds(raw: string): number | null {
  const seconds = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isInteger(seconds) && seconds >= 1 && seconds <= 60 ? seconds : null;
}

function statusCopy(status: ConnectionStatus, isZh: boolean): string {
  const copy: Record<ConnectionStatus, readonly [string, string]> = {
    connecting: ['正在重新连接…', 'Reconnecting…'],
    live: ['实时遥测在线', 'Live Telemetry'],
    paused: ['实时刷新已暂停', 'Live Refresh Paused'],
    stale: ['连接已断开', 'Connection Lost'],
    disconnected: ['连接已断开', 'Connection Lost'],
  };
  return copy[status][isZh ? 0 : 1];
}

function statusColor(
  status: ConnectionStatus,
  incomplete: boolean,
  alertSeverity: 'danger' | 'warn' | null,
): string {
  if (status === 'disconnected' || status === 'stale') return 'var(--sg-danger)';
  if (status === 'connecting') return 'var(--sg-warn)';
  if (alertSeverity === 'danger') return 'var(--sg-danger)';
  if (alertSeverity === 'warn') return 'var(--sg-warn)';
  return status === 'paused' || incomplete ? 'var(--sg-subtle-fg)' : 'var(--sg-success)';
}

export function ProbeStatusPopover({ onSelectNode }: ProbeStatusPopoverProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const customInputRef = useRef<HTMLInputElement>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout>>();
  const spinTimer = useRef<ReturnType<typeof setTimeout>>();
  const settings = effectiveSettings.value;
  const interval = settings.refresh_interval;
  const showEventFeed = settings.show_event_feed;
  const isZh = lang.value === 'zh-CN';
  const currentStatus = connection.value === 'disconnected' || connection.value === 'stale'
    ? connection.value : interval === 0 ? 'paused' : connection.value === 'paused' ? 'connecting' : connection.value;
  const open = activePopover.value === 'probe';
  const mobile = useMobilePopoverMode();
  const portalMounted = useExitPresence(open && mobile);
  const customActive = interval > 0 && !REFRESH_PRESET_SECONDS.includes(interval as 0 | 1 | 2 | 5 | 10);
  const [customSeconds, setCustomSeconds] = useState(customActive ? String(interval) : '');
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [applied, setApplied] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshRun, setRefreshRun] = useState(0);
  const isPrivate = privateSite.value;
  const isLoggedIn = loggedIn.value === true;
  const currentNodes = nodes.value;
  const total = currentNodes.length;
  const { online, highLoad, offline, alerts, danger, incomplete } = telemetrySummary.value;
  const alertCount = showEventFeed && currentStatus === 'live' ? alerts : 0;
  const alertSeverity = alertCount === 0 ? null : danger ? 'danger' : 'warn';

  useAnchoredMobilePopover({
    open: open && !isPrivate,
    mobile,
    fitZoomedViewport: true,
    anchorRef: rootRef,
    anchorSelector: '#probe-status-trigger',
    menuRef,
    placement: 'bottom-end',
    onDismiss: dismissProbe,
  });

  useEffect(() => () => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    if (spinTimer.current) clearTimeout(spinTimer.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    const trigger = rootRef.current?.querySelector<HTMLButtonElement>('#probe-status-trigger') ?? null;
    const menuEl = menuRef.current;
    if (!mobile && menuEl && rootRef.current) {
      menuEl.style.left = 'auto';
      const rootRight = rootRef.current.getBoundingClientRect().right;
      const menuWidth = menuEl.offsetWidth || menuEl.getBoundingClientRect().width;
      const rightShift = Math.min(0, rootRight - menuWidth - 12);
      menuEl.style.right = `${rightShift === 0 ? 0 : Math.round(rightShift)}px`;
    }
    return bindPopoverDismiss('probe', trigger, (target) =>
      Boolean(rootRef.current?.contains(target) || menuRef.current?.contains(target)));
  }, [mobile, open]);

  if (isPrivate) return <div id="probe-status-root" ref={rootRef} class="relative shrink-0" hidden />;

  const clearFeedback = () => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = undefined;
    const group = customInputRef.current?.closest<HTMLElement>('[data-slot="input-group"]');
    if (group) clearTactileError(group);
    setFeedback('');
    setApplied(false);
  };
  const selectPreset = (value: string) => {
    clearFeedback();
    setError('');
    setCustomSeconds('');
    setRefreshInterval(Number(value));
  };
  const applyCustom = (event: SubmitEvent) => {
    event.preventDefault();
    clearFeedback();
    const input = customInputRef.current!;
    const raw = input.value.trim();
    const seconds = parseCustomSeconds(raw);
    const touch = tactileActivation(event.submitter instanceof HTMLButtonElement ? event.submitter : null);
    if (seconds === null) {
      setError(raw
        ? bilingual(lang.value, '仅支持 1–60 秒的整数', 'Use an integer between 1 and 60 seconds')
        : bilingual(lang.value, '请输入 1–60 之间的整数秒数', 'Enter a whole number between 1 and 60'));
      input.focus();
      const group = input.closest<HTMLElement>('[data-slot="input-group"]');
      if (group) showTactileError(group, touch);
      return;
    }
    if (!setRefreshInterval(seconds)) return;
    if (touch) vibrateTap();
    setError('');
    setApplied(true);
    setFeedback(bilingual(lang.value, '刷新频率已应用', 'Refresh interval applied'));
    feedbackTimer.current = setTimeout(clearFeedback, FEEDBACK_MS);
  };
  const manualRefresh = () => {
    refreshNow();
    clearFeedback();
    setRefreshing(true);
    setRefreshRun((run) => run + 1);
    setFeedback(bilingual(lang.value, '已请求刷新', 'Refresh requested'));
    if (spinTimer.current) clearTimeout(spinTimer.current);
    spinTimer.current = setTimeout(() => {
      spinTimer.current = undefined;
      setRefreshing(false);
    }, 540);
    feedbackTimer.current = setTimeout(clearFeedback, FEEDBACK_MS);
  };
  const handleSelectEvent = (nodeId: string, invoker: HTMLElement) => {
    const trigger = rootRef.current?.querySelector<HTMLButtonElement>('#probe-status-trigger') ?? invoker;
    dismissProbe(trigger);
    if (onSelectNode) onSelectNode(nodeId, trigger);
    else openDetail(nodeId);
  };

  const waiting = currentStatus === 'connecting' && lastSyncAt.value > 0;
  const status = waiting ? (isZh ? '等待新数据…' : 'Waiting for an update…') : statusCopy(currentStatus, isZh);
  const disconnected = currentStatus === 'disconnected' || currentStatus === 'stale';
  const connecting = currentStatus === 'connecting';
  const paused = currentStatus === 'paused';
  const color = statusColor(currentStatus, incomplete, alertSeverity);
  const pulse = connecting || (currentStatus === 'live' && (alertCount > 0 || online > 0));
  const rate = formatRefreshBadge(interval, lang.value);
  const lastSync = lastSyncAt.value
    ? new Date(lastSyncAt.value).toLocaleTimeString('en-GB', { hour12: false })
    : '—';
  const badgeText = alertCount > 99 ? '99+' : String(alertCount);
  const triggerAriaLabel = waiting
    ? (isZh ? `探针状态：${status}，上次同步 ${lastSync}，刷新频率 ${rate}` : `Probe status: ${status}, last synced ${lastSync}, refresh ${rate}`)
    : isZh
      ? `探针状态：${status}，${online}/${total} 在线，刷新频率 ${rate}${alertCount > 0 ? `，当前 ${alertCount} 项异常` : ''}`
      : `Probe status: ${status}, ${online}/${total} online, refresh ${rate}${alertCount > 0 ? `, ${alertCount} active ${alertCount === 1 ? 'alert' : 'alerts'}` : ''}`;

  const stats = [
    ['online', isZh ? '在线' : 'Online', online, 'var(--sg-success)', ''],
    ['high', isZh ? '高载' : 'High', highLoad, 'var(--sg-warn)', highLoad > 0 ? 'var(--sg-warn)' : ''],
    ['offline', isZh ? '离线' : 'Offline', offline, 'var(--sg-danger)', offline > 0 ? 'var(--sg-danger)' : ''],
  ] as const;

  const menu = (
    <div
      id="probe-status-menu" ref={menuRef} data-slot="menubar-content"
      data-open={mobile ? undefined : String(open)}
      role="dialog" aria-labelledby="probe-menu-title"
      aria-hidden={open ? undefined : 'true'} inert={open ? undefined : true}
      class="bg-popover sg-popover-anim sg-probe-popover sg-scroll-thin absolute right-0 top-10 z-40 w-[336px] max-w-[calc(100vw-24px)] rounded-lg text-xs sm:w-[348px]"
    >
      <div class="sg-probe-head">
        <div class="min-w-0 flex-1">
          <h2 id="probe-menu-title" class="flex min-w-0 items-center gap-2 text-[13px] font-semibold tracking-[-0.005em] text-foreground">
            <span id="probe-menu-dot" class="sg-probe-dot sg-dot-6"
              style={{ background: color }} data-pulse={String(pulse)} aria-hidden="true" />
            <span id="probe-menu-title-text" class="truncate">{status}</span>
          </h2>
          <p class="sg-probe-sync">
            <span>{isZh ? '上次同步' : 'Updated'}</span>{' '}
            <span id="probe-last-sync" class="tabular-num">{lastSync}</span>
          </p>
        </div>
        <TactileButton id="probe-refresh-now" data-slot="button" data-variant="ghost" tactile="tap"
          class={`${PROBE_BUTTON} sg-probe-refresh-btn inline-flex h-7 shrink-0 items-center gap-1 px-2 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground`}
          onClick={manualRefresh}>
          <Icon id="probe-refresh-icon" key={refreshRun} name="refresh"
            class={`h-3 w-3 shrink-0 ${refreshing ? 'sg-probe-refresh-spin' : ''}`} />
          <span>{isZh ? '立即刷新' : 'Refresh'}</span>
        </TactileButton>
      </div>

      <div class="sg-probe-metrics">
        {waiting && <span class="col-span-full text-muted-foreground">{isZh ? '上次同步数据' : 'Last synced data'}</span>}
        {stats.map(([key, label, count, dot, numColor]) => (
          <div key={key} class="sg-probe-metric">
            <span class="sg-probe-metric-label">
              <span class="sg-dot-6" style={{ background: dot }} aria-hidden="true" />
              <span>{label}</span>
            </span>
            <span id={`probe-count-${key}`} class="sg-probe-metric-value tabular-num"
              data-muted={count === 0 ? 'true' : undefined}
              style={numColor ? { color: numColor } : undefined}>{count}</span>
          </div>
        ))}
      </div>

      {showEventFeed && (
        <ProbeEventsSection
          nodes={currentNodes}
          events={events.value}
          filter={eventFilter.value}
          loggedIn={isLoggedIn}
          privateSite={isPrivate}
          connection={currentStatus}
          waiting={waiting}
          alertCount={alertCount}
          alertSeverity={alertSeverity}
          incomplete={incomplete}
          lang={lang.value}
          onFilterChange={(value) => { eventFilter.value = value; }}
          onSelectEvent={handleSelectEvent}
        />
      )}

      <div class="sg-probe-section">
        <div class="flex items-center justify-between gap-2">
          <span id="probe-interval-label" class="text-[11px] font-medium text-muted-foreground">{isZh ? '刷新频率' : 'Refresh Interval'}</span>
          <span id="probe-interval-current" class="sg-probe-rate-badge">
            {customActive
              ? <>{isZh ? '自定义' : 'Custom'} <span class="tabular-num">{interval}s</span></>
              : <span class={interval > 0 ? 'tabular-num' : undefined}>{rate}</span>}
          </span>
        </div>
        <SegmentedTabs
          ariaLabelledBy="probe-interval-label" optionAttribute="data-probe-interval"
          class="flex h-8 w-full" fullWidth
          options={REFRESH_PRESET_SECONDS.map((seconds) => ({
            value: String(seconds),
            label: seconds === 0 ? (isZh ? '暂停' : 'Pause') : `${seconds}s`,
          }))}
          selected={String(interval)} onSelect={selectPreset}
        />
        <form id="probe-custom-refresh-form" noValidate class="sg-probe-custom" onSubmit={applyCustom}>
          <label for="probe-custom-seconds" class="text-[11px] text-muted-foreground">{isZh ? '自定义秒数' : 'Custom seconds'}</label>
          <div class="flex items-center gap-2">
            <div data-slot="input-group" class="rounded-lg border transition-colors flex h-8 min-w-0 flex-1 items-center gap-2 px-3">
              <span class="sg-input-scale-slot">
                <input
                  ref={customInputRef} id="probe-custom-seconds" name="seconds" type="text"
                  inputMode="numeric" data-slot="input-group-control" enterKeyHint="go"
                  autoComplete="off" autoCorrect="off" autoCapitalize="none" spellcheck={false}
                  value={customSeconds} aria-invalid={error ? 'true' : undefined}
                  aria-describedby="probe-custom-error" placeholder="1–60"
                  class="tabular-num h-full w-full min-w-0 bg-transparent text-xs outline-none"
                  onInput={(event) => { setCustomSeconds(event.currentTarget.value); setError(''); clearFeedback(); }}
                />
              </span>
            </div>
            <TactileButton
              id="probe-custom-apply" data-slot="button" data-variant="outline" type="submit"
              tactile="error" nativePulse={() => parseCustomSeconds(customInputRef.current!.value.trim()) !== null}
              data-applied={applied ? '' : undefined}
              class={`sg-probe-apply ${PROBE_BUTTON} border border-transparent inline-grid h-8 shrink-0 place-items-center px-3 text-[11px] font-medium`}
            >
              <span class="sg-probe-apply-label">{isZh ? '应用' : 'Apply'}</span>
              <span class="sg-action-icon-stack" aria-hidden="true">
                <Icon name="check" class="sg-action-icon-check h-3.5 w-3.5" />
              </span>
            </TactileButton>
          </div>
          <p id="probe-custom-error" role="status" aria-live="polite" class="sg-text-pretty empty:hidden text-[11px] leading-[1.4] text-(--sg-danger)">{error}</p>
          <p id="probe-custom-success" role="status" aria-live="polite" class="sr-only">{feedback}</p>
        </form>
      </div>
    </div>
  );

  return (
    <div id="probe-status-root" ref={rootRef} class="relative shrink-0">
      <button
        type="button" id="probe-status-trigger" data-slot="button" data-variant="outline"
        data-alert-severity={alertSeverity ?? undefined}
        aria-expanded={open ? 'true' : 'false'} aria-controls="probe-status-menu"
        aria-label={triggerAriaLabel}
        class={`${PROBE_BUTTON} inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border border-transparent px-3 text-xs font-medium`}
        onClick={() => togglePopover('probe')}
      >
        <span id="probe-status-dot" class="sg-probe-dot sg-dot-6" data-pulse={String(pulse)} style={{ background: color }} aria-hidden="true" />
        <span id="probe-status-summary">{disconnected ? <>
          <span class="sg-probe-compact">{isZh ? '中断' : 'Offline'}</span>
          <span class="sg-probe-verbose">{isZh ? '连接中断' : 'Disconnected'}</span>
        </> : waiting ? (isZh ? '等待更新…' : 'Updating…') : connecting ? (isZh ? '连接中…' : 'Connecting…') : paused && total === 0 ? rate : <>
          <span class="tabular-num">{online}/{total}</span>
          <span class="sg-probe-verbose">{isZh ? ' 在线' : ' online'}</span>
        </>}</span>
        <span id="probe-status-rate" class={`${interval > 0 ? 'tabular-num ' : ''}sg-probe-verbose`} hidden={connecting || disconnected || (paused && total === 0)}>{rate}</span>
        {alertCount > 0 && (
          <span id="probe-alert-badge" class="sg-probe-alert-badge tabular-num" data-severity={alertSeverity} aria-hidden="true">
            {badgeText}
          </span>
        )}
        <Icon name="chevron-down" class="sg-probe-chevron h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </button>
      {!mobile && menu}
      {mobile && portalMounted && (
        <MobilePopoverPortal visible={open} onDismiss={dismissProbe}>
          {menu}
        </MobilePopoverPortal>
      )}
    </div>
  );
}
