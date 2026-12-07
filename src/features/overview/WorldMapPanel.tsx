import type { LangCode, MapOverlapMode, NormalizedNode, ResolvedTheme } from '../../core/types';
import { bilingual, t } from '../../core/i18n';
import {
  buildMapClusters, renderWorldMap, type MapCluster, type MapHit,
} from '../../canvas/world-map-renderer';
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supportsNativeTactileSwitch } from '../../ui/tactile';
import { WorldMapTooltip } from './WorldMapTooltip';
import {
  useWorldMapInteraction, type TooltipSelection,
} from './world-map-interaction';
export type WorldMapViewportMode = 'grid' | 'carousel' | 'standalone';


export interface WorldMapPanelProps {
  readonly nodes: readonly NormalizedNode[];
  readonly filteredNodeIds?: ReadonlySet<string>;
  readonly overlapMode: MapOverlapMode;
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly showClock: boolean;
  readonly showSolarTerminator: boolean;
  readonly mobileAppMode?: boolean;
  readonly viewportMode?: WorldMapViewportMode;
  readonly onSelectNode: (uuid: string, invoker: HTMLElement) => void;
}


const EMPTY_KEYS = new Set<string>();

const NATIVE_SWITCH_PROPS: JSX.InputHTMLAttributes<HTMLInputElement> & { switch: boolean } = {
  switch: true,
};

function trackedClusters(
  selection: TooltipSelection,
  clusters: readonly MapCluster[],
  focusedNodeId: string | null,
): MapCluster[] {
  const used = new Set<string>();
  const current: MapCluster[] = [];
  for (const previous of selection.clusters) {
    let match = clusters.find((cluster) => cluster.key === previous.key);
    if (!match) {
      const nodeIds = focusedNodeId && previous.nodeIds.includes(focusedNodeId)
        ? [focusedNodeId, ...previous.nodeIds.filter((uuid) => uuid !== focusedNodeId)]
        : previous.nodeIds;
      for (const uuid of nodeIds) {
        match = clusters.find((cluster) =>
          cluster.nodes.some((node) => node.uuid === uuid));
        if (match) break;
      }
    }
    if (!match || used.has(match.key)) continue;
    used.add(match.key);
    current.push(match);
  }
  return current;
}


export function WorldMapPanel({
  nodes, filteredNodeIds, overlapMode, theme, lang, showClock, showSolarTerminator,
  mobileAppMode = false, viewportMode = 'grid', onSelectNode,
}: WorldMapPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const keyboardRef = useRef<HTMLButtonElement>(null);
  const hitsRef = useRef<readonly MapHit[]>([]);
  const rafRef = useRef(0);
  const tooltipScrollRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resizeVersion, setResizeVersion] = useState(0);
  const [positionVersion, setPositionVersion] = useState(0);
  const [keyboardNodeId, setKeyboardNodeId] = useState<string | null>(null);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const [selection, setSelection] = useState<TooltipSelection | null>(null);
  const activeNodeIds = useMemo(
    () => filteredNodeIds ?? new Set(nodes.map((node) => node.uuid)), [filteredNodeIds, nodes],
  );
  const clusters = useMemo(
    () => buildMapClusters(nodes, activeNodeIds, overlapMode), [activeNodeIds, nodes, overlapMode],
  );
  const focusedElement = typeof document === 'undefined' ? null : document.activeElement;
  const focusedNodeId = focusedElement instanceof HTMLElement
    ? focusedElement.dataset.pickNode ?? null : null;
  const selectedClusters = useMemo(
    () => selection ? trackedClusters(selection, clusters, focusedNodeId) : [],
    [clusters, focusedNodeId, selection],
  );
  const selectedKeys = useMemo(
    () => selection ? new Set(selectedClusters.map((cluster) => cluster.key)) : EMPTY_KEYS,
    [selectedClusters, selection],
  );
  const selectedNodes = selectedClusters.flatMap((cluster) => cluster.nodes);
  const keyboardIndex = selection?.keyboard && selectedClusters[0]
    ? clusters.indexOf(selectedClusters[0])
    : keyboardNodeId === null ? -1 : clusters.findIndex((cluster) =>
        cluster.nodes.some((node) => node.uuid === keyboardNodeId));
  const currentIndex = keyboardIndex < 0 ? 0 : keyboardIndex;
  const keyboardCluster = clusters[currentIndex] ?? null;
  const minuteBucket = showSolarTerminator ? Math.floor(nowMs / 60_000) : 0;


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

  useLayoutEffect(() => {
    if (!selection || selectedClusters.length === 0) return;
    const nextClusters = selectedClusters.map((cluster) => ({
      key: cluster.key,
      nodeIds: cluster.nodes.map((node) => node.uuid),
    }));
    const nodeIds = nextClusters.flatMap((cluster) => cluster.nodeIds);
    const interactive = selection.interactive || selection.pinned || selection.keyboard
      || nodeIds.length > 1;
    const clustersUnchanged = nextClusters.length === selection.clusters.length
      && nextClusters.every((cluster, index) => cluster.key === selection.clusters[index]?.key
        && cluster.nodeIds.length === selection.clusters[index]?.nodeIds.length
        && cluster.nodeIds.every((uuid, nodeIndex) =>
          uuid === selection.clusters[index]?.nodeIds[nodeIndex]));
    const nodesUnchanged = nodeIds.length === selection.nodeIds.length
      && nodeIds.every((uuid, index) => uuid === selection.nodeIds[index]);
    if (clustersUnchanged && nodesUnchanged && interactive === selection.interactive) return;
    setSelection({ ...selection, nodeIds, clusters: nextClusters, interactive });
  }, [selectedClusters, selection]);

  useEffect(() => {
    if (selection && selectedClusters.length === 0) setSelection(null);
    if (clusters.length === 0) {
      if (keyboardNodeId !== null) setKeyboardNodeId(null);
    } else if (keyboardIndex < 0) {
      setKeyboardNodeId(clusters[0]!.nodes[0]!.uuid);
    }
  }, [clusters, keyboardIndex, keyboardNodeId, selectedClusters.length, selection]);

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


  useLayoutEffect(() => {
    const tooltip = tooltipRef.current;
    const viewport = viewportRef.current;
    if (!tooltip || !viewport || !selection) return;
    const anchor = hitsRef.current.find((hit) => hit.cluster.key === selectedClusters[0]?.key);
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
  }, [positionVersion, selectedClusters, selection]);

  const tooltipInteractive = Boolean(selection
    && (selection.interactive || selection.pinned || selection.keyboard));
  const interaction = useWorldMapInteraction({
    hitsRef,
    canvasRef,
    tooltipRef,
    keyboardRef,
    clusters,
    keyboardCluster,
    currentIndex,
    selection,
    tooltipInteractive,
    mobileAppMode,
    onSelectNode,
    setSelection,
    setKeyboardNodeId,
  });

  const clock = new Date(nowMs);
  const offsetMinutes = -clock.getTimezoneOffset();
  const offsetHours = Math.floor(Math.abs(offsetMinutes) / 60);
  const offsetRemainder = Math.abs(offsetMinutes) % 60;
  const offsetLabel = offsetMinutes === 0 ? 'UTC'
    : `UTC${offsetMinutes < 0 ? '-' : '+'}${offsetHours}${offsetRemainder ? `:${String(offsetRemainder).padStart(2, '0')}` : ''}`;
  const timeLabel = [clock.getHours(), clock.getMinutes(), clock.getSeconds()]
    .map((value) => String(value).padStart(2, '0')).join(':');
  const keyboardName = keyboardCluster
    ? keyboardCluster.nodes.length > 1
      ? bilingual(lang, `${keyboardCluster.nodes[0]!.name} 等 ${keyboardCluster.nodes.length} 个节点`,
          `${keyboardCluster.nodes.length} nearby nodes including ${keyboardCluster.nodes[0]!.name}`)
      : keyboardCluster.nodes[0]!.name
    : bilingual(lang, '无地图节点', 'No map nodes');
  const canvas = <canvas id="world-map-canvas" ref={canvasRef} tabIndex={-1} role="img"
    aria-labelledby="world-map-title"
    class="absolute inset-0 block h-full w-full outline-none focus-visible:outline-solid focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--focus-line)"
    onPointerDown={interaction.onCanvasPointerDown}
    onPointerUp={interaction.onCanvasPointerUp}
    onPointerCancel={interaction.onCanvasPointerCancel}
    onPointerMove={interaction.onCanvasPointerMove}
    onPointerLeave={interaction.onCanvasPointerLeave}
    onClick={interaction.onCanvasClick}/>;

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
    <div id="map-viewport" ref={viewportRef} data-viewport-mode={viewportMode}
      class={viewportMode === 'carousel'
        ? 'relative min-h-0 flex-1 w-full overflow-hidden rounded-lg'
        : viewportMode === 'standalone'
          ? 'relative h-[340px] w-full overflow-hidden rounded-lg sm:h-[400px]'
          : 'relative w-full overflow-hidden rounded-lg'}
      style={viewportMode === 'grid'
        ? { aspectRatio: '1024 / 473', maxHeight: '400px' }
        : undefined}>
      {supportsNativeTactileSwitch() ? <label class="absolute inset-0 block" aria-hidden="true">
        {canvas}
        <input {...NATIVE_SWITCH_PROPS} class="sg-tactile-switch" type="checkbox"
          tabIndex={-1} aria-hidden="true"/>
      </label> : canvas}
      <button id="map-keyboard-target" ref={keyboardRef} type="button" hidden={clusters.length === 0}
        class="sg-map-keyboard bg-popover absolute bottom-2 left-2 z-10 max-w-[calc(100%-16px)] rounded-lg px-2.5 py-1.5 text-left text-xs"
        aria-labelledby="world-map-title map-keyboard-label" aria-describedby="map-keyboard-help"
        aria-controls="map-tooltip" aria-expanded={selection?.keyboard === true}
        onFocus={() => setKeyboardFocused(true)} onBlur={() => setKeyboardFocused(false)}
        onKeyDown={interaction.onKeyboard}
        onClick={() => keyboardCluster && interaction.activateCluster(keyboardCluster, true)}>
        <span id="map-keyboard-label" class="block truncate font-medium" aria-live="polite" aria-atomic="true">
          {clusters.length > 0 ? `${currentIndex + 1}/${clusters.length} · ${keyboardName}` : keyboardName}
        </span>
        <span id="map-keyboard-help" class="block text-muted-foreground">{t(lang, 'mapKeyboardHelp')}</span>
      </button>
      {selection && selectedNodes.length > 0 && <div id="map-tooltip" ref={tooltipRef}
        role={tooltipInteractive ? 'dialog' : 'tooltip'}
        data-pinned={String(selection.pinned)}
        aria-label={bilingual(lang, '节点详情', 'Node details')}
        class={`bg-popover sg-scroll-thin absolute z-20 w-56 max-w-[calc(100%-16px)] max-h-[calc(100%-16px)] overflow-y-auto rounded-lg px-2.5 py-2 text-[11px] ${tooltipInteractive ? 'pointer-events-auto' : 'pointer-events-none'}`}
        onScroll={(event) => { tooltipScrollRef.current = event.currentTarget.scrollTop; }}
        onPointerEnter={interaction.onTooltipPointerEnter}
        onPointerLeave={interaction.onTooltipPointerLeave}
        onFocusCapture={interaction.onTooltipFocus}
        onBlurCapture={interaction.onTooltipBlur}>
        <WorldMapTooltip nodes={selectedNodes} lang={lang} touchMode={selection.touchMode}
          onSelect={interaction.selectTooltipNode}/>
      </div>}
    </div>
  </div>;
}

function Legend({ color, label }: { readonly color: string; readonly label: string }) {
  return <span class="inline-flex items-center gap-1.5 whitespace-nowrap">
    <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style={{ background: color }}/>
    <span class="sg-panel-text">{label}</span></span>;
}

