import type { LangCode, MapOverlapMode, NormalizedNode, ResolvedTheme } from '../../core/types';
import { formatCityName, formatRate, nodeStatusColor } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import {
  buildMapClusters, hitTestMapCluster, hitTestMapTouch, renderWorldMap, sortNodesBySeverity,
  type MapCluster, type MapHit,
} from '../../canvas/world-map-renderer';
import type {
  TargetedEvent, TargetedKeyboardEvent, TargetedMouseEvent, TargetedPointerEvent,
} from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';

export interface WorldMapPanelProps {
  readonly nodes: readonly NormalizedNode[];
  readonly filteredNodeIds?: ReadonlySet<string>;
  readonly overlapMode: MapOverlapMode;
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly showClock: boolean;
  readonly showSolarTerminator: boolean;
  readonly mobileAppMode?: boolean;
  readonly onSelectNode: (uuid: string, invoker: HTMLElement) => void;
}

interface TooltipSelection {
  readonly keys: readonly string[];
  readonly pinned: boolean; readonly touchMode: boolean; readonly keyboard: boolean;
}

interface PointerDown {
  readonly id: number; readonly type: string; readonly x: number; readonly y: number;
  dragged: boolean;
}

const EMPTY_KEYS = new Set<string>();

export function WorldMapPanel({
  nodes, filteredNodeIds, overlapMode, theme, lang, showClock, showSolarTerminator,
  mobileAppMode = false, onSelectNode,
}: WorldMapPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const keyboardRef = useRef<HTMLButtonElement>(null);
  const hitsRef = useRef<readonly MapHit[]>([]);
  const rafRef = useRef(0);
  const hoverTimerRef = useRef<number | null>(null);
  const pointerDownRef = useRef<PointerDown | null>(null);
  const tooltipScrollRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resizeVersion, setResizeVersion] = useState(0);
  const [positionVersion, setPositionVersion] = useState(0);
  const [keyboardIndex, setKeyboardIndex] = useState(0);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const [selection, setSelection] = useState<TooltipSelection | null>(null);
  const activeNodeIds = useMemo(
    () => filteredNodeIds ?? new Set(nodes.map((node) => node.uuid)), [filteredNodeIds, nodes],
  );
  const clusters = useMemo(
    () => buildMapClusters(nodes, activeNodeIds, overlapMode), [activeNodeIds, nodes, overlapMode],
  );
  const currentIndex = Math.min(keyboardIndex, Math.max(0, clusters.length - 1));
  const keyboardCluster = clusters[currentIndex] ?? null;
  const selectedKeys = useMemo(
    () => selection ? new Set(selection.keys) : EMPTY_KEYS, [selection],
  );
  const selectedClusters = selection?.keys.flatMap((key) => {
    const cluster = clusters.find((candidate) => candidate.key === key);
    return cluster ? [cluster] : [];
  }) ?? [];
  const selectedNodes = selectedClusters.flatMap((cluster) => cluster.nodes);
  const minuteBucket = showSolarTerminator ? Math.floor(nowMs / 60_000) : 0;

  const clearHoverTimer = (): void => {
    if (hoverTimerRef.current === null) return;
    window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = null;
  };

  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const bumpResize = (): void => setResizeVersion((value) => value + 1);
    const bumpPosition = (): void => setPositionVersion((value) => value + 1);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(bumpResize);
    observer?.observe(viewport);
    window.addEventListener('resize', bumpResize);
    window.addEventListener('scroll', bumpPosition, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', bumpResize);
      window.removeEventListener('scroll', bumpPosition, true);
    };
  }, []);

  useEffect(() => {
    const closeOutside = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Node) || !selection?.pinned) return;
      if (viewportRef.current?.contains(target) || tooltipRef.current?.contains(target)
        || keyboardRef.current?.contains(target)) return;
      setSelection(null);
    };
    document.addEventListener('pointerdown', closeOutside, true);
    return () => document.removeEventListener('pointerdown', closeOutside, true);
  }, [selection?.pinned]);

  useEffect(() => {
    if (selection && selectedClusters.length === 0) setSelection(null);
    if (keyboardIndex !== currentIndex) setKeyboardIndex(currentIndex);
  }, [currentIndex, keyboardIndex, selectedClusters.length, selection]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const viewport = viewportRef.current;
    if (!canvas || !viewport) return;
    const rect = viewport.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) {
      hitsRef.current = [];
      return;
    }
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      const context = canvas.getContext('2d');
      if (!context) return;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, rect.width, rect.height);
      hitsRef.current = renderWorldMap(context, {
        width: rect.width,
        height: rect.height,
        nodes,
        activeNodeIds,
        overlapMode,
        isLight: theme === 'light',
        showTerminator: showSolarTerminator,
        selectedKeys,
        keyboardKey: keyboardFocused ? keyboardCluster?.key : null,
        nowMs: Date.now(),
      });
      setPositionVersion((value) => value + 1);
    });
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [activeNodeIds, keyboardCluster?.key, keyboardFocused, minuteBucket, nodes, overlapMode,
    resizeVersion, selectedKeys, showSolarTerminator, theme]);

  useEffect(() => () => clearHoverTimer(), []);

  useLayoutEffect(() => {
    const tooltip = tooltipRef.current;
    const viewport = viewportRef.current;
    if (!tooltip || !viewport || !selection) return;
    const anchor = hitsRef.current.find((hit) => hit.cluster.key === selection.keys[0]);
    if (!anchor) return;
    tooltip.scrollTop = tooltipScrollRef.current;
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    const gap = 12;
    const pad = 8;
    let left = anchor.xPct > 58 ? anchor.cx - tooltip.offsetWidth - gap : anchor.cx + gap;
    if (left < pad) left = anchor.cx + gap;
    left = Math.max(pad, Math.min(left, width - tooltip.offsetWidth - pad));
    let top = anchor.yPct < 42 ? anchor.cy + gap : anchor.cy - tooltip.offsetHeight - gap;
    if (top < pad) top = anchor.cy + gap;
    top = Math.max(pad, Math.min(top, height - tooltip.offsetHeight - pad));
    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
    if (selection.keyboard && document.activeElement === keyboardRef.current) {
      tooltip.querySelector<HTMLButtonElement>('[data-pick-node]')?.focus({ preventScroll: true });
    }
  }, [positionVersion, selection, selectedNodes.length]);

  const activateCluster = (cluster: MapCluster, invoker: HTMLElement, keyboard: boolean): void => {
    clearHoverTimer();
    if (cluster.nodes.length === 1) {
      setSelection(null);
      onSelectNode(cluster.nodes[0]!.uuid, invoker);
      return;
    }
    setSelection({ keys: [cluster.key], pinned: true, touchMode: false, keyboard });
  };

  const localPoint = (clientX: number, clientY: number): readonly [number, number] => {
    const rect = canvasRef.current?.getBoundingClientRect();
    return [clientX - (rect?.left ?? 0), clientY - (rect?.top ?? 0)];
  };

  const scheduleHover = (cluster: MapCluster | null): void => {
    clearHoverTimer();
    if (selection?.pinned) return;
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setSelection(cluster
        ? { keys: [cluster.key], pinned: false, touchMode: false, keyboard: false }
        : null);
    }, cluster ? 90 : 180);
  };

  const onCanvasPointerMove = (event: TargetedPointerEvent<HTMLCanvasElement>): void => {
    const down = pointerDownRef.current;
    if (event.pointerType === 'touch') {
      if (down?.id === event.pointerId && !down.dragged
        && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8) down.dragged = true;
      return;
    }
    const [x, y] = localPoint(event.clientX, event.clientY);
    const cluster = hitTestMapCluster(hitsRef.current, x, y);
    event.currentTarget.style.cursor = cluster ? 'pointer' : 'default';
    if (cluster?.key === selection?.keys[0]) {
      clearHoverTimer();
      return;
    }
    scheduleHover(cluster);
  };

  const onCanvasClick = (event: TargetedMouseEvent<HTMLCanvasElement>): void => {
    const down = pointerDownRef.current;
    pointerDownRef.current = null;
    if (down?.dragged || (down && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8)) return;
    const [x, y] = localPoint(event.clientX, event.clientY);
    const touchMode = down?.type === 'touch' || (!down
      && (mobileAppMode || window.matchMedia?.('(pointer: coarse)').matches));
    const matches = touchMode
      ? hitTestMapTouch(hitsRef.current, x, y)
      : (() => {
          const match = hitTestMapCluster(hitsRef.current, x, y);
          return match ? [match] : null;
        })();
    if (!matches) {
      setSelection(null);
      return;
    }
    event.stopPropagation();
    if (!touchMode && matches[0]!.nodes.length === 1) {
      onSelectNode(matches[0]!.nodes[0]!.uuid, event.currentTarget);
      return;
    }
    const keys = matches.map((cluster) => cluster.key);
    const same = selection?.pinned && keys.length === selection.keys.length
      && keys.every((key) => selection.keys.includes(key));
    setSelection(same ? null : { keys, pinned: true, touchMode, keyboard: false });
  };

  const onKeyboard = (event: TargetedKeyboardEvent<HTMLButtonElement>): void => {
    if (!keyboardCluster) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = Math.max(0, currentIndex - 1);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = Math.min(clusters.length - 1, currentIndex + 1);
    } else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = clusters.length - 1;
    else if (event.key === 'Enter') {
      event.preventDefault();
      activateCluster(keyboardCluster, event.currentTarget, true);
      return;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    setSelection(null);
    setKeyboardIndex(nextIndex);
  };

  const clock = new Date(nowMs);
  const offsetMinutes = -clock.getTimezoneOffset();
  const offsetHours = Math.floor(Math.abs(offsetMinutes) / 60);
  const offsetRemainder = Math.abs(offsetMinutes) % 60;
  const offsetLabel = offsetMinutes === 0 ? 'UTC'
    : `UTC${offsetMinutes < 0 ? '-' : '+'}${offsetHours}${offsetRemainder ? `:${String(offsetRemainder).padStart(2, '0')}` : ''}`;
  const timeLabel = [clock.getHours(), clock.getMinutes(), clock.getSeconds()]
    .map((value) => String(value).padStart(2, '0')).join(':');
  const tooltipInteractive = selection?.pinned || selectedNodes.length > 1;
  const sortedTooltipNodes = sortNodesBySeverity(selectedNodes);
  const keyboardName = keyboardCluster
    ? keyboardCluster.nodes.length > 1
      ? bilingual(lang, `${keyboardCluster.nodes[0]!.name} 等 ${keyboardCluster.nodes.length} 个节点`,
          `${keyboardCluster.nodes.length} nearby nodes including ${keyboardCluster.nodes[0]!.name}`)
      : keyboardCluster.nodes[0]!.name
    : bilingual(lang, '无地图节点', 'No map nodes');

  return <div id="world-map-panel" data-slot="panel"
    class="glass-panel relative flex flex-col overflow-hidden rounded-lg px-4 pt-3.5 pb-4">
    <div class="sg-panel-header mb-2.5 flex-wrap">
      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <h2 class="sg-panel-title">
          <svg class="sg-panel-title-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
            stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="10"/><path d="M2 12h20"/>
            <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
          </svg>
          <span id="world-map-title" class="sg-panel-text">{t(lang, 'mapTitle')}</span>
        </h2>
        {showClock && <span id="map-clock"
          class="sg-panel-meta mono-num inline-flex items-center gap-1 whitespace-nowrap text-[11px]"
          style={{ color: 'var(--muted-foreground)' }}>
          <span id="map-clock-offset" class="sg-panel-text"
            style={{ color: 'var(--sg-subtle-fg)' }}>{offsetLabel}</span>
          <span id="map-clock-time" class="sg-panel-text">{timeLabel}</span>
        </span>}
      </div>
      <div class="sg-panel-meta flex items-center gap-3 whitespace-nowrap text-[11px]"
        style={{ color: 'var(--muted-foreground)' }}>
        <Legend color="var(--sg-success)" label={t(lang, 'online')}/>
        <Legend color="var(--sg-warn)" label={t(lang, 'highLoad')}/>
        <Legend color="var(--sg-danger)" label={t(lang, 'offline')}/>
      </div>
    </div>
    <div id="map-viewport" ref={viewportRef} class="relative w-full overflow-hidden rounded-lg"
      style={{ aspectRatio: '1024 / 473', maxHeight: '400px' }}>
      <canvas id="world-map-canvas" ref={canvasRef} tabIndex={-1} role="img"
        aria-labelledby="world-map-title"
        class="absolute inset-0 block h-full w-full outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--focus-line)"
        onPointerDown={(event) => {
          pointerDownRef.current = { id: event.pointerId, type: event.pointerType,
            x: event.clientX, y: event.clientY, dragged: false };
        }}
        onPointerUp={(event) => {
          if (pointerDownRef.current?.id === event.pointerId) pointerDownRef.current.dragged ||= false;
        }}
        onPointerCancel={() => { pointerDownRef.current = null; }} onPointerMove={onCanvasPointerMove}
        onPointerLeave={(event) => {
          if (event.pointerType === 'touch') return;
          event.currentTarget.style.cursor = 'default';
          scheduleHover(null);
        }}
        onClick={onCanvasClick}/>
      <button id="map-keyboard-target" ref={keyboardRef} type="button" hidden={clusters.length === 0}
        class="sg-map-keyboard bg-popover absolute bottom-2 left-2 z-10 max-w-[calc(100%-16px)] rounded-lg px-2.5 py-1.5 text-left text-xs"
        aria-labelledby="world-map-title map-keyboard-label" aria-describedby="map-keyboard-help"
        aria-controls="map-tooltip" aria-expanded={selection?.keyboard === true}
        onFocus={() => setKeyboardFocused(true)} onBlur={() => setKeyboardFocused(false)}
        onKeyDown={onKeyboard}
        onClick={(event) => keyboardCluster && activateCluster(keyboardCluster, event.currentTarget, true)}>
        <span id="map-keyboard-label" class="block truncate font-medium" aria-live="polite" aria-atomic="true">
          {clusters.length > 0 ? `${currentIndex + 1}/${clusters.length} · ${keyboardName}` : keyboardName}
        </span>
        <span id="map-keyboard-help" class="block text-muted-foreground">{t(lang, 'mapKeyboardHelp')}</span>
      </button>
      {selection && selectedNodes.length > 0 && <div id="map-tooltip" ref={tooltipRef}
        role={tooltipInteractive ? 'dialog' : 'tooltip'}
        aria-label={bilingual(lang, '节点详情', 'Node details')}
        class={`bg-popover sg-scroll-thin absolute z-20 w-56 max-w-[calc(100%-16px)] max-h-[calc(100%-16px)] overflow-y-auto rounded-lg px-2.5 py-2 text-[11px] ${tooltipInteractive ? 'pointer-events-auto' : 'pointer-events-none'}`}
        onScroll={(event: TargetedEvent<HTMLDivElement>) => { tooltipScrollRef.current = event.currentTarget.scrollTop; }}
        onPointerEnter={clearHoverTimer}
        onPointerLeave={(event) => { if (event.pointerType !== 'touch') scheduleHover(null); }}>
        <TooltipContent nodes={sortedTooltipNodes} lang={lang} touchMode={selection.touchMode}
          onSelect={(uuid, event) => { setSelection(null); onSelectNode(uuid, event.currentTarget); }}/>
      </div>}
    </div>
  </div>;
}

function Legend({ color, label }: { readonly color: string; readonly label: string }) {
  return <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
    <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style={{ background: color }}/>
    <span class="sg-panel-text">{label}</span></span>;
}

function TooltipContent({ nodes, lang, touchMode, onSelect }: {
  readonly nodes: readonly NormalizedNode[]; readonly lang: LangCode; readonly touchMode: boolean;
  readonly onSelect: (uuid: string, event: TargetedMouseEvent<HTMLButtonElement>) => void;
}) {
  const multi = nodes.length > 1;
  const regions = new Set(nodes.map((node) => node.region.trim().toUpperCase()).filter(Boolean));
  const sameRegion = regions.size === 1;
  const city = sameRegion ? formatCityName(nodes[0]!.city || nodes[0]!.region, lang)
    : bilingual(lang, `${nodes.length} 个邻近节点`, `${nodes.length} nearby nodes`);
  return <>
    {multi && <div class="mb-1.5 flex items-center justify-between gap-2 pb-0.5">
      <div class="flex items-center gap-1.5 font-medium"><span>{nodes[0]!.flag || '◎'}</span><span>{city}</span></div>
      <span class="mono-num text-[10px]" style={{ color: 'var(--muted-foreground)' }}>
        {nodes.filter((node) => node.online).length}/{nodes.length} {t(lang, 'online')}</span>
    </div>}
    <div data-map-tip-list class={multi ? 'max-h-36 space-y-1 overflow-y-auto' : ''}>
      {nodes.map((node) => <button key={node.uuid} type="button" data-pick-node={node.uuid}
        class={`${multi ? `flex items-center justify-between gap-2 rounded-sm ${touchMode ? 'px-2 py-2' : 'px-1.5 py-1'}` : 'block'} w-full cursor-pointer text-left transition-colors hover:bg-white/10`}
        onClick={(event) => onSelect(node.uuid, event)}>
        <span class="flex min-w-0 items-center gap-1.5">
          {multi && <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]"
            style={{ background: nodeStatusColor(node) }}/>} {!sameRegion && <span>{node.flag || node.region}</span>}
          <span class="truncate font-medium">{node.name}</span>
        </span>
        <span class="mono-num shrink-0 text-[10px]" style={{ color: 'var(--muted-foreground)' }}>
          {node.online ? (multi ? `${node.cpu.toFixed(0)}%`
            : `CPU ${node.cpu.toFixed(1)}% · ↑ ${formatRate(node.netOut)}`) : t(lang, 'offline')}</span>
      </button>)}
    </div>
  </>;
}
