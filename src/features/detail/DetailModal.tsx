import { useEffect, useRef, useState } from 'preact/hooks';
import { loadNodeHistory, type LoadHistory, type PingHistory } from '../../core/history';
import { copyInstanceLink } from '../../core/route';
import type { DetailTab, HistoryHours, LangCode, LiveNetworkFrame, LoadingEffect, NormalizedNode, ResolvedTheme } from '../../core/types';
import { createDialogLifecycle, type DialogLifecycleController } from '../mobile/dialogLifecycle';
import { DetailHeader } from './DetailHeader';
import { DetailHistoryCard, type DetailHistoryStatus } from './DetailHistoryCard';
import { DetailLiveNetCard } from './DetailLiveNetCard';
import { DetailSpecsGrid } from './DetailSpecsGrid';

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
  readonly onOpenChange: (open: boolean) => void;
  readonly onPinnedChange?: (nodeId: string, pinned: boolean) => void;
  readonly onTabChange?: (tab: DetailTab) => void;
  readonly onHoursChange?: (hours: HistoryHours) => void;
  readonly fetchHistory?: DetailHistoryFetcher;
  readonly copyLink?: (nodeId: string, host: HTMLElement | null) => Promise<boolean>;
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
  hasPing = true, initialTab = 'load', initialHours = 6, loadingEffect, featuredPingTasks,
  onOpenChange, onPinnedChange, onTabChange, onHoursChange,
  fetchHistory = fetchNodeHistory,
  copyLink = (nodeId, host) => copyInstanceLink(nodeId, { host }),
}: DetailModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const lifecycleRef = useRef<DialogLifecycleController | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const sequenceRef = useRef(0);
  const wasOpenRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  const [tab, setTab] = useState<DetailTab>(hasPing ? initialTab : 'load');
  const [hours, setHours] = useState<HistoryHours>(initialHours);
  const [pingAvailable, setPingAvailable] = useState(hasPing);
  const [status, setStatus] = useState<DetailHistoryStatus>('loading');
  const [history, setHistory] = useState<LoadHistory | PingHistory>();
  onOpenChangeRef.current = onOpenChange;

  const dismiss = (): void => {
    requestRef.current?.abort();
    onOpenChangeRef.current(false);
  };

  useEffect(() => {
    setPingAvailable(hasPing);
    setTab(hasPing ? initialTab : 'load');
    setHours(initialHours);
    setHistory(undefined);
    setStatus('loading');
  }, [node?.uuid, hasPing, initialHours, initialTab]);

  useEffect(() => {
    if (!pingAvailable && tab === 'ping') {
      setTab('load');
      onTabChange?.('load');
    }
  }, [pingAvailable, tab]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!dialog || !panel) return;
    const lifecycle = createDialogLifecycle({
      dialog,
      panel,
      onRequestClose: dismiss,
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
    if (open) lifecycle.present();
    else if (wasOpenRef.current) lifecycle.dismiss();
    wasOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    requestRef.current?.abort();
    const currentNode = node;
    if (!open || !currentNode || tab === 'ping' && !pingAvailable) return;
    const controller = new AbortController();
    const sequence = ++sequenceRef.current;
    requestRef.current = controller;
    setStatus('loading');
    setHistory(undefined);
    void fetchHistory(currentNode.uuid, hours, tab, controller.signal, featuredPingTasks).then(
      (result) => {
        if (controller.signal.aborted || sequence !== sequenceRef.current) return;
        if (tab === 'ping' && !('empty' in result) && result.series.length === 0) {
          setPingAvailable(false);
          setTab('load');
          onTabChange?.('load');
          return;
        }
        setHistory(result);
        setStatus('ready');
      },
      (error: unknown) => {
        if (controller.signal.aborted || sequence !== sequenceRef.current) return;
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setStatus('error');
      },
    );
    return () => controller.abort();
  }, [open, node?.uuid, tab, hours, pingAvailable, featuredPingTasks, fetchHistory]);

  useEffect(() => () => {
    sequenceRef.current += 1;
    requestRef.current?.abort();
  }, []);

  const changeTab = (next: DetailTab): void => {
    if (next === 'ping' && !pingAvailable) return;
    requestRef.current?.abort();
    setTab(next);
    onTabChange?.(next);
  };
  const changeHours = (next: HistoryHours): void => {
    requestRef.current?.abort();
    setHours(next);
    onHoursChange?.(next);
  };

  return (
    <dialog ref={dialogRef} id="detail-modal" data-open={String(open)} closedby="any" aria-labelledby="detail-title" class="sg-native-dialog overscroll-contain backdrop:overflow-hidden backdrop:overscroll-contain">
      <div ref={panelRef} id="detail-dialog" data-slot="dialog-content" class="km-page-instance bg-popover sg-scroll-thin max-h-[88dvh] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-lg p-5">
        {node && <>
          <DetailHeader node={node} lang={lang} loggedIn={loggedIn} pinned={pinned} onPinnedChange={(next) => onPinnedChange?.(node.uuid, next)} onClose={dismiss} copyLink={copyLink} />
          <div class="sg-detail-sheet-body sg-scroll-thin">
            <DetailHistoryCard node={node} tab={tab} hours={hours} hasPing={pingAvailable} status={status} history={history} theme={theme} lang={lang} loadingEffect={loadingEffect} onTabChange={changeTab} onHoursChange={changeHours} />
            <DetailLiveNetCard node={node} frames={frames} theme={theme} lang={lang} />
            <DetailSpecsGrid node={node} loggedIn={loggedIn} lang={lang} />
          </div>
        </>}
      </div>
    </dialog>
  );
}

export default DetailModal;
