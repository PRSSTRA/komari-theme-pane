import { useEffect, useRef, useState } from 'preact/hooks';
import { loadNodeHistory, type LoadHistory, type PingHistory } from '../../core/history';
import { copyInstanceLink } from '../../core/route';
import type { DetailTab, HistoryHours, LangCode, LiveNetworkFrame, LoadingEffect, NormalizedNode, ResolvedTheme } from '../../core/types';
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
  readonly loadingEffect?: LoadingEffect;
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

function historyKey(uuid: string, tab: DetailTab, hours: HistoryHours): string {
  return `${uuid}:${tab}:${hours}`;
}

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
  hasPing, initialTab = 'load', initialHours = 6, loadingEffect, featuredPingTasks, invoker,
  onOpenChange, onPinnedChange, onTabChange, onHoursChange,
  fetchHistory = fetchNodeHistory,
  copyLink = (nodeId, host, isCurrent) => copyInstanceLink(nodeId, { host, isCurrent }),
}: DetailModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const lifecycleRef = useRef<DialogLifecycleController | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const cacheRef = useRef(new Map<string, LoadHistory | PingHistory>());
  const failedKeysRef = useRef(new Set<string>());
  const fetcherRef = useRef(fetchHistory);
  const sequenceRef = useRef(0);
  const wasOpenRef = useRef(false);
  const tabTouchedRef = useRef(false);
  const pingCapabilityRef = useRef(hasPing === true);
  const fallbackNotifiedRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  const openRef = useRef(open);
  const [tab, setTab] = useState<DetailTab>(hasPing === true ? initialTab : 'load');
  const tabRef = useRef(tab);
  const [hours, setHours] = useState<HistoryHours>(initialHours);
  const [pingAvailable, setPingAvailable] = useState(hasPing === true);
  const [status, setStatus] = useState<DetailHistoryStatus>('loading');
  const [history, setHistory] = useState<LoadHistory | PingHistory>();
  const [presentationId, setPresentationId] = useState(0);
  const displayedPinned = useRef(pinned);
  const [displayedNode, setDisplayedNode] = useState<NormalizedNode | null>(() => open ? node : null);
  onOpenChangeRef.current = onOpenChange;
  tabRef.current = tab;
  openRef.current = open;
  if (fetcherRef.current !== fetchHistory) {
    fetcherRef.current = fetchHistory;
    cacheRef.current.clear();
    failedKeysRef.current.clear();
  }

  useEffect(() => {
    if (open && node) setDisplayedNode(node);
  }, [open, node]);

  const dismiss = (): void => {
    sequenceRef.current += 1;
    requestRef.current?.abort();
    onOpenChangeRef.current(false);
  };

  useEffect(() => {
    if (!open || !node) return;
    tabTouchedRef.current = false;
    fallbackNotifiedRef.current = false;
    pingCapabilityRef.current = hasPing === true;
    const nextTab = hasPing === true ? initialTab : 'load';
    tabRef.current = nextTab;
    setPingAvailable(hasPing === true);
    setTab(nextTab);
    setHours(initialHours);
    setHistory(undefined);
    setStatus('loading');
  }, [open, node?.uuid, hasPing, initialHours, initialTab]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!dialog || !panel) return;
    const lifecycle = createDialogLifecycle({
      dialog,
      panel,
      onRequestClose: dismiss,
      onExitComplete: () => setDisplayedNode(null),
      initialFocus: (sheetMode) => sheetMode ? panel.querySelector<HTMLElement>('button') : null,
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

  useEffect(() => {
    requestRef.current?.abort();
    const currentNode = node;
    if (!open || !currentNode) return;
    const controller = new AbortController();
    const sequence = ++sequenceRef.current;
    requestRef.current = controller;
    const cache = cacheRef.current;
    const failedKeys = failedKeysRef.current;
    const activeKey = historyKey(currentNode.uuid, tab, hours);
    const cachedActive = cache.get(activeKey);
    setHistory(cachedActive);
    setStatus(cachedActive ? 'ready' : failedKeys.has(activeKey) ? 'error' : 'loading');

    const applyPingCapability = (ping: PingHistory): void => {
      if (ping.series.length > 0) pingCapabilityRef.current = true;
      const capable = hasPing === true || pingCapabilityRef.current;
      setPingAvailable(capable);
      if (capable && initialTab === 'ping' && !tabTouchedRef.current && tabRef.current === 'load') {
        const pingKey = historyKey(currentNode.uuid, 'ping', hours);
        tabRef.current = 'ping';
        setTab('ping');
        setHistory(cache.get(pingKey) ?? ping);
        setStatus('ready');
      } else if (!capable && tabRef.current === 'ping') {
        tabRef.current = 'load';
        setTab('load');
        const loadResult = cache.get(historyKey(currentNode.uuid, 'load', hours));
        setHistory(loadResult);
        setStatus(loadResult ? 'ready' : 'loading');
      }
      if (!capable && initialTab === 'ping' && !fallbackNotifiedRef.current) {
        fallbackNotifiedRef.current = true;
        onTabChange?.('load');
      }
    };

    const cachedPing = cache.get(historyKey(currentNode.uuid, 'ping', hours));
    if (cachedPing && isPingHistory(cachedPing)) applyPingCapability(cachedPing);

    for (const requestTab of HISTORY_TABS) {
      const key = historyKey(currentNode.uuid, requestTab, hours);
      if (cache.has(key)) continue;
      failedKeys.delete(key);
      void fetchHistory(
        currentNode.uuid,
        hours,
        requestTab,
        controller.signal,
        featuredPingTasks,
      ).then(
        (result) => {
          if (controller.signal.aborted || sequence !== sequenceRef.current) return;
          cache.set(key, result);
          failedKeys.delete(key);
          if (requestTab === 'ping' && isPingHistory(result)) applyPingCapability(result);
          if (tabRef.current === requestTab) {
            setHistory(result);
            setStatus('ready');
          }
        },
        (error: unknown) => {
          if (controller.signal.aborted || sequence !== sequenceRef.current) return;
          if (error instanceof DOMException && error.name === 'AbortError') return;
          failedKeys.add(key);
          if (tabRef.current === requestTab) setStatus('error');
        },
      );
    }
    return () => controller.abort();
  }, [open, node?.uuid, hours, hasPing, initialTab, featuredPingTasks, fetchHistory]);

  useEffect(() => () => {
    sequenceRef.current += 1;
    requestRef.current?.abort();
  }, []);

  const changeTab = (next: DetailTab): void => {
    if (!open) return;
    if (next === 'ping' && !pingAvailable) return;
    tabTouchedRef.current = true;
    tabRef.current = next;
    setTab(next);
    const key = node ? historyKey(node.uuid, next, hours) : '';
    const cached = key ? cacheRef.current.get(key) : undefined;
    setHistory(cached);
    setStatus(cached ? 'ready' : key && failedKeysRef.current.has(key) ? 'error' : 'loading');
    onTabChange?.(next);
  };
  const changeHours = (next: HistoryHours): void => {
    if (!open) return;
    sequenceRef.current += 1;
    requestRef.current?.abort();
    setHours(next);
    setHistory(undefined);
    setStatus('loading');
    onHoursChange?.(next);
  };
  const changePinned = (next: boolean): void => {
    if (!open || !node) return;
    onPinnedChange?.(node.uuid, next);
  };

  const renderedNode = open && node ? node : displayedNode;
  if (open && node) displayedPinned.current = pinned;

  return (
    <dialog ref={dialogRef} id="detail-modal" data-open={String(open)} closedby="any" aria-labelledby="detail-title" class="sg-native-dialog overscroll-contain backdrop:overflow-hidden backdrop:overscroll-contain">
      <div ref={panelRef} id="detail-dialog" inert={!open} data-slot="dialog-content" class="km-page-instance bg-popover sg-scroll-thin max-h-[88dvh] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-lg p-5">
        {renderedNode && <>
          <DetailHeader open={open} presentationId={presentationId} node={renderedNode} lang={lang} loggedIn={loggedIn} pinned={displayedPinned.current} onPinnedChange={changePinned} onClose={dismiss} copyLink={copyLink} />
          <div class="sg-detail-sheet-body sg-scroll-thin">
            <DetailKpis node={renderedNode} lang={lang} />
            <DetailHistoryCard active={open} node={renderedNode} tab={tab} hours={hours} hasPing={pingAvailable} status={status} history={history} theme={theme} lang={lang} loadingEffect={loadingEffect} onTabChange={changeTab} onHoursChange={changeHours} />
            <div class="mt-3.5 grid grid-cols-1 gap-3 md:grid-cols-[1.06fr_1.18fr]">
              <DetailLiveNetCard active={open} node={renderedNode} frames={frames} theme={theme} lang={lang} />
              <DetailSystemCard node={renderedNode} lang={lang} />
            </div>
            {loggedIn === true && <DetailBillingCard node={renderedNode} lang={lang} />}
          </div>
        </>}
      </div>
    </dialog>
  );
}

export default DetailModal;
