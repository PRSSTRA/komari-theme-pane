import { useEffect, useRef, useState } from 'preact/hooks';
import { formatRefreshBadge } from '../../core/format';
import { bilingual } from '../../core/i18n';
import { REFRESH_PRESET_SECONDS } from '../../core/preferences';
import {
  activePopover,
  connection,
  effectiveSettings,
  lang,
  lastSyncAt,
  nodes,
  privateSite,
  refreshNow,
  setRefreshInterval,
  togglePopover,
} from '../../core/store';
import type { ConnectionStatus } from '../../core/types';
import { positionMenu } from '../../ui/floating';
import { Icon } from '../../ui/icons';
import { SegmentedTabs } from '../../ui/primitives';
import { TactileButton } from '../../ui/tactile';
import {
  MobilePopoverPortal,
  useAnchoredMobilePopover,
  useExitPresence,
  useMobilePopoverMode,
} from './popoverPortal';

const FEEDBACK_MS = 1_800;

function statusCopy(status: ConnectionStatus, isZh: boolean): string {
  const copy: Record<ConnectionStatus, readonly [string, string]> = {
    connecting: ['正在连接探针…', 'Connecting…'],
    live: ['实时遥测在线', 'Live Telemetry'],
    paused: ['实时刷新已暂停', 'Live Refresh Paused'],
    stale: ['遥测数据已过期', 'Telemetry Stale'],
    disconnected: ['遥测连接中断', 'Telemetry Disconnected'],
  };
  return copy[status][isZh ? 0 : 1];
}

function statusColor(status: ConnectionStatus): string {
  if (status === 'disconnected' || status === 'stale') return 'var(--sg-danger)';
  if (status === 'connecting') return 'var(--sg-warn)';
  if (status === 'paused') return 'var(--sg-subtle-fg)';
  return 'var(--sg-success)';
}

export function ProbeStatusPopover() {
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout>>();
  const spinTimer = useRef<ReturnType<typeof setTimeout>>();
  const interval = effectiveSettings.value.refresh_interval;
  const isZh = lang.value === 'zh-CN';
  const currentStatus = interval === 0 ? 'paused' : connection.value;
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
  const online = nodes.value.filter((node) => node.online === true).length;
  const highLoad = nodes.value.filter((node) => node.online === true && node.cpu >= 88).length;
  const offline = nodes.value.filter((node) => node.online === false).length;

  useAnchoredMobilePopover({
    open: portalMounted,
    mobile,
    anchorRef: rootRef,
    anchorSelector: '#probe-status-trigger',
    menuRef,
    placement: 'bottom-start',
  });

  useEffect(() => () => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    if (spinTimer.current) clearTimeout(spinTimer.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    const trigger = rootRef.current?.querySelector<HTMLButtonElement>('#probe-status-trigger') ?? null;
    if (!mobile) void positionMenu(trigger, menuRef.current, 'bottom-start');
    const closeOutside = (event: PointerEvent) => {
      if (
        event.target instanceof Node
        && !rootRef.current?.contains(event.target)
        && !menuRef.current?.contains(event.target)
      ) activePopover.value = null;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        activePopover.value = null;
        trigger?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [mobile, open]);

  if (privateSite.value) return null;

  const clearFeedback = () => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = undefined;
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
    const raw = customSeconds.trim();
    const seconds = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 60) {
      setError(raw
        ? bilingual(lang.value, '仅支持 1–60 秒的整数', 'Use an integer between 1 and 60 seconds')
        : bilingual(lang.value, '请输入 1–60 之间的整数秒数', 'Enter a whole number between 1 and 60'));
      return;
    }
    if (!setRefreshInterval(seconds)) return;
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
  const status = statusCopy(currentStatus, isZh);
  const summary = currentStatus === 'connecting'
    ? (isZh ? '连接中…' : 'Connecting…')
    : currentStatus === 'disconnected' || currentStatus === 'stale'
      ? (isZh ? '连接中断' : 'Disconnected')
      : `${online}/${nodes.value.length}${isZh ? ' 在线' : ' online'}`;
  const lastSync = lastSyncAt.value
    ? new Date(lastSyncAt.value).toLocaleTimeString(isZh ? 'zh-CN' : 'en')
    : '—';

  const menu = (
    <div
      id="probe-status-menu"
      ref={menuRef}
      data-slot="menubar-content"
      data-open={open ? 'true' : 'false'}
      role="dialog"
      aria-labelledby="probe-menu-title"
      aria-hidden={open ? undefined : 'true'}
      inert={open ? undefined : true}
      class="bg-popover sg-popover-anim sg-popover-left absolute left-0 top-10 z-40 w-72 max-w-[calc(100vw-24px)] rounded-lg p-3 text-xs"
    >
      <div class="flex items-center justify-between gap-2 pb-2.5">
        <div class="flex min-w-0 items-center gap-2">
          <h2 id="probe-menu-title" class="flex min-w-0 items-center gap-1.5 text-xs font-semibold tracking-tight">
            <span class="sg-probe-dot h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style={{ background: statusColor(currentStatus) }} />
            <span>{status}</span>
          </h2>
          <span id="probe-last-sync" class="mono-num shrink-0 text-[11px] text-muted-foreground">{lastSync}</span>
        </div>
        <TactileButton class="inline-flex h-6 items-center gap-1 rounded-lg px-1.5 text-[11px]" onClick={manualRefresh}>
          <Icon
            id="probe-refresh-icon"
            key={refreshRun}
            name="refresh"
            class={`h-3 w-3 ${refreshing ? 'sg-probe-refresh-spin' : ''}`}
          />
          {isZh ? '立即刷新' : 'Refresh'}
        </TactileButton>
      </div>
      <div class="sg-probe-summary-well flex items-center justify-between gap-2 px-2.5 py-2 text-[11px]">
        <span>{isZh ? '在线' : 'Online'} <b class="mono-num">{online}</b></span>
        <span>{isZh ? '高载' : 'High Load'} <b class="mono-num">{highLoad}</b></span>
        <span>{isZh ? '离线' : 'Offline'} <b class="mono-num">{offline}</b></span>
      </div>
      <div class="mt-3 space-y-2">
        <div class="flex items-center justify-between gap-2 text-[11px]">
          <span id="probe-interval-label">{isZh ? '刷新频率' : 'Refresh Interval'}</span>
          <span class="mono-num">{customActive ? `${isZh ? '自定义' : 'Custom'} ${interval}s` : formatRefreshBadge(interval, lang.value)}</span>
        </div>
        <SegmentedTabs
          ariaLabelledBy="probe-interval-label"
          class="flex h-8 w-full"
          fullWidth
          options={REFRESH_PRESET_SECONDS.map((seconds) => ({ value: String(seconds), label: seconds === 0 ? (isZh ? '暂停' : 'Pause') : `${seconds}s` }))}
          selected={customActive ? undefined : String(interval)}
          onSelect={selectPreset}
        />
        <form id="probe-custom-refresh-form" noValidate class="space-y-1.5 pt-0.5" onSubmit={applyCustom}>
          <label for="probe-custom-seconds" class="block text-[11px]">{isZh ? '自定义秒数（1–60 秒）' : 'Custom seconds (1–60s)'}</label>
          <div class="flex items-center gap-1.5">
            <div data-slot="input-group" class="flex h-8 flex-1 items-center rounded-lg border px-2.5">
              <input
                id="probe-custom-seconds"
                value={customSeconds}
                inputMode="numeric"
                aria-invalid={error ? 'true' : undefined}
                aria-describedby="probe-custom-error"
                placeholder="1–60"
                class="mono-num w-full min-w-0 bg-transparent text-xs outline-none"
                onInput={(event) => { setCustomSeconds(event.currentTarget.value); setError(''); clearFeedback(); }}
              />
            </div>
            <TactileButton
              type="submit"
              tactile="error"
              data-applied={applied ? '' : undefined}
              class="sg-probe-apply inline-grid h-8 place-items-center rounded-lg px-2.5 text-[11px]"
            >
              <span class="sg-probe-apply-label">{isZh ? '应用' : 'Apply'}</span>
              <span class="sg-action-icon-stack" aria-hidden="true">
                <Icon name="check" class="sg-action-icon-check h-3.5 w-3.5" />
              </span>
            </TactileButton>
          </div>
          <p id="probe-custom-error" role="status" aria-live="polite" class="empty:hidden text-[11px] text-(--sg-danger)">{error}</p>
          <p role="status" aria-live="polite" class="sr-only">{feedback}</p>
        </form>
      </div>
    </div>
  );

  return (
    <div id="probe-status-root" ref={rootRef} class="relative shrink-0">
      <TactileButton
        id="probe-status-trigger"
        data-slot="button"
        data-variant="outline"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls="probe-status-menu"
        aria-label={`${isZh ? '探针状态' : 'Probe status'}: ${status}`}
        class="inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-transparent px-2.5 text-xs font-medium sm:px-3"
        onClick={() => togglePopover('probe')}
      >
        <span class="sg-probe-dot h-[6px] w-[6px] shrink-0 rounded-[1.5px]" data-pulse={currentStatus === 'live' ? 'true' : 'false'} style={{ background: statusColor(currentStatus) }} aria-hidden="true" />
        <span>{summary}</span>
        <span class="mono-num sg-probe-verbose">{formatRefreshBadge(interval, lang.value)}</span>
        <Icon name="chevron-down" class="sg-probe-chevron h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </TactileButton>
      {!mobile && menu}
      {mobile && portalMounted && (
        <MobilePopoverPortal visible={open} onDismiss={() => { activePopover.value = null; }}>
          {menu}
        </MobilePopoverPortal>
      )}
    </div>
  );
}
