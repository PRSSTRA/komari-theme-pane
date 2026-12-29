import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { loadNodeHistory, type LoadHistory, type PingHistory } from '../../core/history';
import { pingCapabilitySession, pingNodeIds, rememberPingCapability } from '../../core/ping-capability';
import { copyInstanceLink } from '../../core/route';
import type { DetailTab, HistoryHours, LangCode, LiveNetworkFrame, NormalizedNode, ResolvedTheme } from '../../core/types';
import { createDialogLifecycle, type DialogLifecycleController } from '../mobile/dialogLifecycle';
import { DetailHeader } from './DetailHeader';
import { DetailHistoryCard, type DetailHistoryStatus } from './DetailHistoryCard';
import { DetailLiveNetCard } from './DetailLiveNetCard';
import { DetailBillingCard, DetailKpis, DetailSystemCard } from './DetailSpecsGrid';

export type DetailHistoryFetcher = (
  uuid: string,
  hours: HistoryHours,
  tab: DetailTab,
  signal: AbortSignal,
  featuredOrder?: ReadonlyMap<number, number>,
) => Promise<LoadHistory | PingHistory>;

export interface DetailModalProps {
  readonly open: boolean;
  readonly node: NormalizedNode | null;
  readonly loggedIn: boolean;
  readonly lang?: LangCode;
  readonly theme?: ResolvedTheme;
  readonly frames?: readonly LiveNetworkFrame[];
  readonly pinned?: boolean;
  readonly hasPing?: boolean;
  readonly initialTab?: DetailTab;
  readonly initialHours?: HistoryHours;
  readonly featuredPingTasks?: ReadonlyMap<number, number>;
  readonly invoker?: HTMLElement | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly onPinnedChange?: (nodeId: string, pinned: boolean) => void;
  readonly onTabChange?: (tab: DetailTab) => void;
  readonly onHoursChange?: (hours: HistoryHours) => void;
  readonly fetchHistory?: DetailHistoryFetcher;
  readonly copyLink?: (nodeId: string, host: HTMLElement | null, isCurrent?: () => boolean) => Promise<boolean>;
}

const HISTORY_TABS: readonly DetailTab[] = ['load', 'ping'];
type HistoryResults = Partial<Record<DetailTab, LoadHistory | PingHistory | false>>;

function isPingHistory(history: LoadHistory | PingHistory): history is PingHistory {
  return !('empty' in history);
}

async function fetchNodeHistory(
  uuid: string,
  hours: HistoryHours,
  tab: DetailTab,
  signal: AbortSignal,
  featuredOrder?: ReadonlyMap<number, number>,
): Promise<LoadHistory | PingHistory> {
  return tab === 'load'
    ? loadNodeHistory(uuid, hours, 'load', signal, featuredOrder)
    : loadNodeHistory(uuid, hours, 'ping', signal, featuredOrder);
}

export function DetailModal({
  open, node, loggedIn, lang = 'zh-CN', theme = 'dark', frames = [], pinned = false,
  hasPing, initialTab = 'load', initialHours = 6, featuredPingTasks, invoker,
  onOpenChange, onPinnedChange, onTabChange, onHoursChange,
  fetchHistory = fetchNodeHistory,
  copyLink = (nodeId, host, isCurrent) => copyInstanceLink(nodeId, { host, isCurrent }),
}: DetailModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const lifecycleRef = useRef<DialogLifecycleController | null>(null);
  const wasOpenRef = useRef(false);
  const tabTouchedRef = useRef(false);
  const fallbackNotifiedRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  const openRef = useRef(open);
  const [requestedTab, setTab] = useState<DetailTab>(initialTab);
  const [requestedHours, setHours] = useState<HistoryHours>(initialHours);
  const [, updateHistory] = useState(0);
  const [displayedNode, setDisplayedNode] = useState<NormalizedNode | null>(() => open ? node : null);
  const renderedNode = open && node ? node : displayedNode;
  const pingAvailable = hasPing === true || (renderedNode !== null && pingNodeIds.value.has(renderedNode.uuid));
  const tab = pingAvailable ? requestedTab : 'load';
  const initialPingRef = useRef(false);
  const capabilityScope = pingCapabilitySession.value;
  const [presentationId, setPresentationId] = useState(0);
  const displayedPinned = useRef(pinned);
  const systemLayout = useRef<{
    uuid: string; temperatureRow: boolean; waitingForBootstrap: boolean; bootstrapFrame?: LiveNetworkFrame;
  }>();
  const hours = open && (!openRef.current || systemLayout.current?.uuid !== node?.uuid)
    ? initialHours : requestedHours;
  const historyRequest = useMemo(() => ({ results: {} as HistoryResults, scope: capabilityScope, loggedIn }),
    [open, node?.uuid, hours, loggedIn, capabilityScope, featuredPingTasks, fetchHistory]);
  const requestRef = useRef<{ owner: typeof historyRequest; controller: AbortController }>();
  const outgoingHistory = useRef<{
    owner: typeof historyRequest; result: HistoryResults[DetailTab];
    tab: DetailTab; hours: HistoryHours; pingAvailable: boolean;
  }>();
  const outgoing = outgoingHistory.current;
  const exitingChart = !open && renderedNode && outgoing?.owner.scope === capabilityScope
    && outgoing.owner.loggedIn === loggedIn ? outgoing : undefined;
  const result = open ? historyRequest.results[tab] : exitingChart?.result;
  useLayoutEffect(() => {
    // The exit may paint after another result settles; keep only what was committed.
    if (open && node) outgoingHistory.current = { owner: historyRequest, result, tab, hours, pingAvailable };
    else if (!exitingChart) outgoingHistory.current = undefined;
  }, [open, node?.uuid, historyRequest, result, tab, hours, pingAvailable, exitingChart]);
  if (open && node) {
    const layout = systemLayout.current;
    if (!openRef.current || layout?.uuid !== node.uuid) {
      systemLayout.current = { uuid: node.uuid, temperatureRow: node.temp > 0, waitingForBootstrap: frames.length === 0 };
    } else if (layout.waitingForBootstrap && frames.length > 0) {
      layout.waitingForBootstrap = false;
      if (!layout.temperatureRow && node.temp > 0) {
        layout.temperatureRow = true;
        layout.bootstrapFrame = frames[0];
      }
    }
  }
  const keepBootstrapHeight = frames.length === 1 && systemLayout.current?.bootstrapFrame === frames[0];
  onOpenChangeRef.current = onOpenChange;
  initialPingRef.current = requestedTab === 'ping' && !pingAvailable && !tabTouchedRef.current;
  openRef.current = open;

  const cancelHistory = (): void => {
    const request = requestRef.current;
    requestRef.current = undefined;
    request?.controller.abort();
  };

  useEffect(() => {
    if (open && node) setDisplayedNode(node);
  }, [open, node]);

  const dismiss = (): void => {
    cancelHistory();
    onOpenChangeRef.current(false);
  };

  useEffect(() => {
    if (!open || !node) return;
    tabTouchedRef.current = false;
    fallbackNotifiedRef.current = false;
    setTab(initialTab);
    setHours(initialHours);
  }, [open, node?.uuid]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!dialog || !panel) return;
    const lifecycle = createDialogLifecycle({
      dialog,
      panel,
      scrollElement: () => panel.querySelector<HTMLElement>('.sg-detail-sheet-body'),
      onRequestClose: dismiss,
      onExitComplete: () => setDisplayedNode(null),
      initialFocus: (sheetMode) => sheetMode ? panel.querySelector<HTMLElement>('#detail-title') : null,
    });
    lifecycleRef.current = lifecycle;
    return () => {
      lifecycleRef.current = null;
      lifecycle.dispose();
    };
  }, []);

  useEffect(() => {
    const lifecycle = lifecycleRef.current;
    if (!lifecycle) return;
    if (open) setPresentationId(lifecycle.present(invoker));
    else if (wasOpenRef.current) lifecycle.dismiss();
    wasOpenRef.current = open;
  }, [open]);

  useLayoutEffect(() => {
    if (!open || !node) return;
    requestRef.current = { owner: historyRequest, controller: new AbortController() };
    return cancelHistory;
  }, [historyRequest]);

  useEffect(() => {
    const request = requestRef.current;
    if (!open || !node || request?.owner !== historyRequest) return;
    const { controller } = request;
    const currentNodeId = node.uuid;
    const isCurrent = (): boolean => requestRef.current === request && !capabilityScope.aborted;
    const applyPingCapability = (ping: PingHistory): void => {
      if (ping.series.length > 0) rememberPingCapability(currentNodeId, capabilityScope);
      else if (initialPingRef.current && !fallbackNotifiedRef.current) {
        fallbackNotifiedRef.current = true;
        onTabChange?.('load');
      }
    };
    for (const requestTab of HISTORY_TABS) {
      void fetchHistory(
        currentNodeId,
        hours,
        requestTab,
        controller.signal,
        featuredPingTasks,
      ).then(
        (result) => {
          if (!isCurrent()) return;
          historyRequest.results[requestTab] = result;
          if (requestTab === 'ping' && isPingHistory(result)) applyPingCapability(result);
          updateHistory((revision) => revision + 1);
        },
        (error: unknown) => {
          if (!isCurrent()) return;
          if (error instanceof DOMException && error.name === 'AbortError') return;
          historyRequest.results[requestTab] = false;
          updateHistory((revision) => revision + 1);
        },
      );
    }
  }, [historyRequest]);

  const changeTab = (next: DetailTab): void => {
    if (!open) return;
    if (next === 'ping' && !pingAvailable) return;
    tabTouchedRef.current = true;
    setTab(next);
    onTabChange?.(next);
  };
  const changeHours = (next: HistoryHours): void => {
    if (!open || next === hours) return;
    cancelHistory();
    setHours(next);
    onHoursChange?.(next);
  };
  const changePinned = (next: boolean): void => {
    if (!open || !node) return;
    onPinnedChange?.(node.uuid, next);
  };

  const history = result || undefined;
  const status: DetailHistoryStatus = history ? 'ready' : result === false ? 'error' : 'loading';
  if (open && node) displayedPinned.current = pinned;

  return (
    <dialog ref={dialogRef} id="detail-modal" data-open="false" closedby="any" aria-labelledby="detail-title" class="sg-native-dialog overscroll-contain backdrop:overflow-hidden backdrop:overscroll-contain">
      <div ref={panelRef} id="detail-dialog" inert={!open} data-slot="dialog-content" class="km-page-instance bg-popover flex max-h-[88dvh] w-full max-w-3xl flex-col overflow-hidden overscroll-contain rounded-lg p-0">
        {renderedNode && <>
          <DetailHeader open={open} presentationId={presentationId} node={renderedNode} lang={lang} loggedIn={loggedIn} pinned={displayedPinned.current} onPinnedChange={changePinned} onClose={dismiss} copyLink={copyLink} />
          <div class="sg-detail-sheet-body sg-scroll-thin" tabIndex={0} role="region" aria-labelledby="detail-title">
            <DetailKpis node={renderedNode} lang={lang} />
            <DetailHistoryCard key={renderedNode.uuid} active={open} node={renderedNode}
              tab={exitingChart?.tab ?? tab} hours={exitingChart?.hours ?? hours}
              hasPing={exitingChart?.pingAvailable ?? pingAvailable} status={status} history={history}
              theme={theme} lang={lang} onTabChange={changeTab} onHoursChange={changeHours} />
            <div class="mt-3 grid grid-cols-1 items-start gap-3 sm:gap-4 md:grid-cols-[1.06fr_1.18fr]">
              <DetailLiveNetCard active={open} node={renderedNode} frames={frames} theme={theme} lang={lang} keepBootstrapHeight={keepBootstrapHeight} />
              <DetailSystemCard node={renderedNode} lang={lang} temperatureRow={systemLayout.current?.temperatureRow ?? false} />
            </div>
            {loggedIn === true && <DetailBillingCard node={renderedNode} lang={lang} />}
          </div>
        </>}
      </div>
    </dialog>
  );
}

export default DetailModal;
