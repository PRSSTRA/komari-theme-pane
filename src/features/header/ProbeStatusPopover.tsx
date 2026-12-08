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
import { clearTactileError, showTactileError, tactileActivation, TactileButton, vibrateTap } from '../../ui/tactile';
import {
  MobilePopoverPortal,
  useAnchoredMobilePopover,
  useExitPresence,
  useMobilePopoverMode,
} from './popoverPortal';

const FEEDBACK_MS = 1_800;

const PROBE_BUTTON = 'rounded-lg cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';

function dismissProbe() {
  if (activePopover.value === 'probe') activePopover.value = null;
}

function parseCustomSeconds(raw: string): number | null {
  const seconds = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isInteger(seconds) && seconds >= 1 && seconds <= 60 ? seconds : null;
}

function statusCopy(status: ConnectionStatus, isZh: boolean): string {
  const copy: Record<ConnectionStatus, readonly [string, string]> = {
    connecting: ['正在连接探针…', 'Connecting…'],
    live: ['实时遥测在线', 'Live Telemetry'],
    paused: ['实时刷新已暂停', 'Live Refresh Paused'],
    stale: ['遥测连接中断', 'Telemetry Disconnected'],
    disconnected: ['遥测连接中断', 'Telemetry Disconnected'],
  };
  return copy[status][isZh ? 0 : 1];
}

function statusColor(status: ConnectionStatus, online: number, total: number): string {
  if (status === 'disconnected' || status === 'stale') return 'var(--sg-danger)';
  if (status === 'connecting') return 'var(--sg-warn)';
  if (status === 'paused' || total === 0) return 'var(--sg-subtle-fg)';
  if (online === 0) return 'var(--sg-danger)';
  return online < total ? 'var(--sg-warn)' : 'var(--sg-success)';
}

export function ProbeStatusPopover() {
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const customInputRef = useRef<HTMLInputElement>(null);
  const feedbackTimer = useRef<ReturnType<typeof setTimeout>>();
  const spinTimer = useRef<ReturnType<typeof setTimeout>>();
  const interval = effectiveSettings.value.refresh_interval;
  const isZh = lang.value === 'zh-CN';
  const currentStatus = connection.value === 'disconnected' || connection.value === 'stale'
    ? connection.value : interval === 0 ? 'paused' : connection.value;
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
  const total = nodes.value.length;
  let online = 0, highLoad = 0, offline = 0;
  if (!privateSite.value) {
    for (const node of nodes.value) {
      if (node.online === true) {
        online++;
        if (node.cpu >= 88) highLoad++;
      } else if (node.online === false) offline++;
    }
  }

  useAnchoredMobilePopover({
    open: open && !privateSite.value,
    mobile,
    anchorRef: rootRef,
    anchorSelector: '#probe-status-trigger',
    menuRef,
    placement: 'bottom-start',
    onDismiss: dismissProbe,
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

  if (privateSite.value) return <div id="probe-status-root" ref={rootRef} class="relative shrink-0" hidden />;

  const clearFeedback = () => {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    feedbackTimer.current = undefined;
    const group = customInputRef.current?.parentElement;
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
      showTactileError(input.parentElement!, touch);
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
  const status = statusCopy(currentStatus, isZh);
  const disconnected = currentStatus === 'disconnected' || currentStatus === 'stale';
  const connecting = currentStatus === 'connecting';
  const paused = currentStatus === 'paused';
  const color = statusColor(currentStatus, online, total);
  const pulse = connecting || (currentStatus === 'live' && online > 0);
  const rate = formatRefreshBadge(interval, lang.value);
  const lastSync = lastSyncAt.value
    ? new Date(lastSyncAt.value).toLocaleTimeString('en-GB', { hour12: false })
    : '—';

  const menu = (
    <div
      id="probe-status-menu"
      ref={menuRef}
      data-slot="menubar-content"
      data-open={mobile ? undefined : String(open)}
      role="dialog"
      aria-labelledby="probe-menu-title"
      aria-hidden={open ? undefined : 'true'}
      inert={open ? undefined : true}
      class="bg-popover sg-popover-anim sg-popover-left absolute left-0 top-10 z-40 w-72 max-w-[calc(100vw-24px)] rounded-lg p-3 text-xs"
    >
      <div class="flex items-center justify-between gap-2 pb-2.5">
        <div class="flex min-w-0 items-center gap-2">
          <h2 id="probe-menu-title" class="flex min-w-0 items-center gap-1.5 text-xs font-semibold tracking-tight">
            <span id="probe-menu-dot" class="sg-probe-dot h-[6px] w-[6px] shrink-0 rounded-[1.5px]"
              style={{ background: color }} data-pulse={String(pulse)} aria-hidden="true" />
            <span id="probe-menu-title-text" class="truncate">{status}</span>
          </h2>
          <span id="probe-last-sync" class="mono-num shrink-0 text-[11px] text-muted-foreground">{lastSync}</span>
        </div>
        <TactileButton id="probe-refresh-now" data-slot="button" data-variant="ghost"
          tactile="tap"
          class={`${PROBE_BUTTON} inline-flex h-6 shrink-0 items-center gap-1 px-1.5 text-[11px] font-medium text-muted-foreground hover:bg-accent hover:text-foreground`}
          onClick={manualRefresh}>
          <Icon
            id="probe-refresh-icon"
            key={refreshRun}
            name="refresh"
            class={`h-3 w-3 shrink-0 ${refreshing ? 'sg-probe-refresh-spin' : ''}`}
          />
          <span>{isZh ? '立即刷新' : 'Refresh'}</span>
        </TactileButton>
      </div>
      <div class="sg-probe-summary-well flex items-center justify-between gap-2 px-2.5 py-2 text-[11px]">
        {([
          ['online', isZh ? '在线' : 'Online', online, 'var(--sg-success)'],
          ['high', isZh ? '高载' : 'High Load', highLoad, 'var(--sg-warn)'],
          ['offline', isZh ? '离线' : 'Offline', offline, 'var(--sg-danger)'],
        ] as const).map(([key, label, count, dot]) => (
          <span key={key} class="inline-flex items-center gap-1.5 whitespace-nowrap text-muted-foreground">
            <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style={{ background: dot }} aria-hidden="true" />
            <span>{label}</span>
            <span id={`probe-count-${key}`} class="mono-num font-semibold text-foreground">{count}</span>
          </span>
        ))}
      </div>
      <div class="mt-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span id="probe-interval-label" class="text-[11px] font-medium text-muted-foreground">{isZh ? '刷新频率' : 'Refresh Interval'}</span>
          <span id="probe-interval-current" class="mono-num text-[11px] font-medium">{customActive ? `${isZh ? '自定义' : 'Custom'} ${interval}s` : rate}</span>
        </div>
        <SegmentedTabs
          ariaLabelledBy="probe-interval-label"
          optionAttribute="data-probe-interval"
          class="flex h-8 w-full"
          fullWidth
          options={REFRESH_PRESET_SECONDS.map((seconds) => ({ value: String(seconds), label: seconds === 0 ? (isZh ? '暂停' : 'Pause') : `${seconds}s` }))}
          selected={String(interval)}
          onSelect={selectPreset}
        />
        <form id="probe-custom-refresh-form" noValidate class="space-y-1.5 pt-0.5" onSubmit={applyCustom}>
          <label for="probe-custom-seconds" class="block text-[11px] text-muted-foreground">{isZh ? '自定义秒数（1–60 秒）' : 'Custom seconds (1–60s)'}</label>
          <div class="flex items-center gap-1.5">
            <div data-slot="input-group" class="rounded-lg border transition-colors flex h-8 flex-1 items-center gap-1.5 px-2.5">
              <input
                ref={customInputRef}
                id="probe-custom-seconds"
                name="seconds"
                type="text"
                data-slot="input-group-control"
                pattern="[0-9]*"
                maxLength={2}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellcheck={false}
                enterKeyHint="done"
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
              id="probe-custom-apply"
              data-slot="button"
              data-variant="outline"
              type="submit"
              tactile="error"
              nativePulse={() => parseCustomSeconds(customInputRef.current!.value.trim()) !== null}
              data-applied={applied ? '' : undefined}
              class={`sg-probe-apply ${PROBE_BUTTON} border border-transparent inline-grid h-8 shrink-0 place-items-center px-2.5 text-[11px] font-medium`}
            >
              <span class="sg-probe-apply-label">{isZh ? '应用' : 'Apply'}</span>
              <span class="sg-action-icon-stack" aria-hidden="true">
                <Icon name="check" class="sg-action-icon-check h-3.5 w-3.5" />
              </span>
            </TactileButton>
          </div>
          <p id="probe-custom-error" role="status" aria-live="polite" class="empty:hidden text-[11px] text-(--sg-danger)">{error}</p>
          <p id="probe-custom-success" role="status" aria-live="polite" class="sr-only">{feedback}</p>
        </form>
      </div>
    </div>
  );

  return (
    <div id="probe-status-root" ref={rootRef} class="relative shrink-0">
      <button
        type="button"
        id="probe-status-trigger"
        data-slot="button"
        data-variant="outline"
        aria-expanded={open ? 'true' : 'false'}
        aria-controls="probe-status-menu"
        aria-label={isZh
          ? `探针状态：${status}，${online}/${total} 在线，刷新频率 ${rate}`
          : `Probe status: ${status}, ${online}/${total} online, refresh ${rate}`}
        class={`${PROBE_BUTTON} inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap border border-transparent px-2.5 text-xs font-medium sm:px-3`}
        onClick={() => togglePopover('probe')}
      >
        <span id="probe-status-dot" class="sg-probe-dot h-[6px] w-[6px] shrink-0 rounded-[1.5px]" data-pulse={String(pulse)} style={{ background: color }} aria-hidden="true" />
        <span id="probe-status-summary">{disconnected ? <>
          <span class="sg-probe-compact">{isZh ? '中断' : 'Offline'}</span>
          <span class="sg-probe-verbose">{isZh ? '连接中断' : 'Disconnected'}</span>
        </> : connecting ? (isZh ? '连接中…' : 'Connecting…') : paused && total === 0 ? rate : <>
          <span class="mono-num">{online}/{total}</span>
          <span class="sg-probe-verbose">{isZh ? ' 在线' : ' online'}</span>
        </>}</span>
        <span id="probe-status-rate" class="mono-num sg-probe-verbose" hidden={connecting || disconnected || (paused && total === 0)}>{rate}</span>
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
