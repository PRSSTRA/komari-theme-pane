import type { LangCode, MapOverlapMode, NormalizedNode, ResolvedTheme } from '../../core/types';
import type { MapScale } from '../../core/preference-values';
import { clamp } from '../../canvas/easing';
import { WORLD_MAP_ASPECT } from '../../canvas/world-map-field';
import { bilingual, t } from '../../core/i18n';
import { activePopover } from '../../core/store';
import {
  buildMapClusters, renderWorldMap, type MapCluster, type MapHit,
} from '../../canvas/world-map-renderer';
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { supportsNativeTactileSwitch } from '../../ui/tactile';
import { Icon } from '../../ui/icons';
import { WorldMapTooltip } from './WorldMapTooltip';
import {
  useWorldMapInteraction, type TooltipSelection,
} from './world-map-interaction';
export type WorldMapViewportMode = 'grid' | 'standalone' | 'atlas';


interface WorldMapPanelProps {
  readonly nodes: readonly NormalizedNode[];
  readonly filteredNodeIds?: ReadonlySet<string>;
  readonly overlapMode: MapOverlapMode;
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly showSolarTerminator: boolean;
  readonly mobileAppMode?: boolean;
  readonly viewportMode?: WorldMapViewportMode;
  readonly mapScale?: MapScale;
  readonly underNavbar?: boolean;
  readonly hasBottomOverlay?: boolean;
  readonly onSelectNode: (uuid: string, invoker: HTMLElement) => void;
}


const EMPTY_KEYS = new Set<string>();
const NATIVE_SWITCH_PROPS: JSX.InputHTMLAttributes<HTMLInputElement> & { switch: boolean } = { switch: true };
const hasOpenDialog = (el: HTMLElement | null): boolean =>
  Boolean(el?.closest('#sg-stage')?.querySelector('dialog[open]'));
const selectionKey = (clusters: readonly { readonly key: string; readonly nodeIds: readonly string[] }[]): string =>
  clusters.map((cluster) => `${cluster.key}:${cluster.nodeIds.join(',')}`).join('|');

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


function atlasLayout(width: number, scale: MapScale, underNav: boolean, mobile: boolean, overlay: boolean) {
  const inset = width <= 639
    ? { top: underNav ? (mobile ? 62 : 52) : 12, bottom: 8, x: 2, pitch: width <= 460 ? 4.5 : 5 }
    : width <= 1023
      ? { top: underNav ? 52 : 16, bottom: overlay ? 28 : 16, x: 12 }
      : { top: underNav ? 52 : 20, bottom: overlay ? 32 : 20, x: 36 };
  const base = width <= 639 ? clamp(width * 0.56, 212, 260) : clamp(width * 0.3, 296, 356);
  const original = Math.min(base - inset.top - inset.bottom, (width - 2 * inset.x) / WORLD_MAP_ASPECT);
  const height = scale === '75' ? original : original * 1.25 * Number(scale) / 100;
  return {
    inset,
    height: base + height - original,
    width: Math.max(width, height * WORLD_MAP_ASPECT + 2 * inset.x),
  };
}

export function WorldMapPanel({
  nodes, filteredNodeIds, overlapMode, theme, lang, showSolarTerminator,
  mobileAppMode = false, viewportMode = 'grid', mapScale = '100', underNavbar = false,
  hasBottomOverlay = false, onSelectNode,
}: WorldMapPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const keyboardRef = useRef<HTMLButtonElement>(null);
  const hitsRef = useRef<readonly MapHit[]>([]);
  const drawnSizeRef = useRef({ width: 0, height: 0 });
  const rafRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [resizeVersion, setResizeVersion] = useState(0);
  const [viewportWidth, setViewportWidth] = useState(0);
  const atlas = useMemo(() => viewportMode === 'atlas' && viewportWidth
    ? atlasLayout(viewportWidth, mapScale, underNavbar, mobileAppMode, hasBottomOverlay) : null,
  [viewportMode, viewportWidth, mapScale, underNavbar, mobileAppMode, hasBottomOverlay]);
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
  const active = typeof document === 'undefined' ? null : document.activeElement;
  const focusedRow = active instanceof HTMLButtonElement && tooltipRef.current?.contains(active)
    ? active : null;
  const focusedNodeId = focusedRow?.dataset.pickNode ?? null;
  const hadKeyboardFocus = active !== null && active === keyboardRef.current;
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
    if (!showSolarTerminator) return;
    const interval = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(interval);
  }, [showSolarTerminator]);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const bumpResize = (): void => {
      setViewportWidth(viewport.clientWidth);
      setResizeVersion((value) => value + 1);
    };
    setViewportWidth(viewport.clientWidth);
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

  useLayoutEffect(() => {
    const scroll = scrollRef.current;
    if (scroll && atlas) scroll.scrollLeft = (atlas.width - viewportWidth) / 2;
  }, [atlas, viewportWidth]);

  useLayoutEffect(() => {
    if (!selection || selectedClusters.length === 0) return;
    const nextClusters = selectedClusters.map((cluster) => ({
      key: cluster.key,
      nodeIds: cluster.nodes.map((node) => node.uuid),
    }));
    const nodeIds = nextClusters.flatMap((cluster) => cluster.nodeIds);
    const interactive = selection.interactive || selection.pinned || selection.keyboard || nodeIds.length > 1;
    if (selectionKey(nextClusters) === selectionKey(selection.clusters) && interactive === selection.interactive) return;
    setSelection({ ...selection, nodeIds, clusters: nextClusters, interactive });
  }, [selectedClusters, selection]);

  useEffect(() => {
    if (clusters.length === 0) {
      if (keyboardNodeId !== null) setKeyboardNodeId(null);
    } else if (keyboardIndex < 0) {
      setKeyboardNodeId(clusters[0]!.nodes[0]!.uuid);
    }
  }, [clusters, keyboardIndex, keyboardNodeId, selectedClusters.length, selection]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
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
      drawnSizeRef.current = { width: rect.width, height: rect.height };
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, rect.width, rect.height);
      const isAtlas = viewportMode === 'atlas';
      hitsRef.current = renderWorldMap(context, {
        width: rect.width,
        height: rect.height,
        clusters,
        overlapMode,
        isLight: theme === 'light',
        showTerminator: showSolarTerminator,
        selectedKeys,
        keyboardKey: keyboardFocused ? keyboardCluster?.key : null,
        nowMs: Date.now(),
        edgeFade: isAtlas,
        atlasInset: atlas?.inset,
      });
      const scroll = scrollRef.current;
      if (scroll && keyboardFocused) {
        const hit = hitsRef.current.find((item) => item.cluster.key === keyboardCluster?.key);
        if (hit && (hit.cx < scroll.scrollLeft + 12 || hit.cx > scroll.scrollLeft + scroll.clientWidth - 12)) {
          scroll.scrollLeft = hit.cx - scroll.clientWidth / 2;
        }
      }
      setPositionVersion((value) => value + 1);
    });
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [atlas, clusters, keyboardCluster?.key, keyboardFocused, minuteBucket,
    overlapMode, resizeVersion, selectedKeys, showSolarTerminator, theme, viewportMode]);


  useLayoutEffect(() => {
    const tooltip = tooltipRef.current;
    const viewport = viewportRef.current;
    if (!tooltip || !viewport || !selection) return;
    if (focusedRow && document.activeElement === document.body && !activePopover.peek() && !hasOpenDialog(viewport)) {
      const next = tooltip.contains(focusedRow) ? focusedRow : selection.keyboard
        ? tooltip.querySelector<HTMLButtonElement>('[data-pick-node]') : canvasRef.current;
      next?.focus({ preventScroll: true });
    } else if (selection.keyboard && document.activeElement === keyboardRef.current) {
      tooltip.querySelector<HTMLButtonElement>('[data-pick-node]')?.focus({ preventScroll: true });
    }
    const anchor = hitsRef.current.find((hit) => hit.cluster.key === selectedClusters[0]?.key);
    if (!anchor) return;
    const width = viewport.clientWidth;
    const height = viewport.clientHeight;
    const x = anchor.xPct * (atlas?.width ?? width) / 100 - (scrollRef.current?.scrollLeft ?? 0);
    const y = anchor.yPct * (atlas?.height ?? height) / 100;
    const gap = 12;
    const pad = 8;
    const nav = underNavbar
      ? viewport.closest('#sg-stage')?.querySelector<HTMLElement>('.km-navbar')
      : null;
    const navOverlap = nav
      ? Math.max(0, nav.getBoundingClientRect().bottom - viewport.getBoundingClientRect().top)
      : 0;
    const topPad = Math.max(pad, Math.ceil(navOverlap) + pad);
    const tipWidth = tooltip.offsetWidth;
    const tipHeight = tooltip.offsetHeight;
    let left = x > width * 0.58 ? x - tipWidth - gap : x + gap;
    if (left < pad) left = x + gap;
    left = Math.max(pad, Math.min(left, width - tipWidth - pad));
    const desktopAtlas = viewportMode === 'atlas' && width >= 640;
    const bottomPad = desktopAtlas && hasBottomOverlay ? 36 : hasBottomOverlay ? 12 : pad;
    const relY = (y - topPad) / Math.max(1, height - topPad - bottomPad);
    let top = relY < 0.42 ? y + gap : y - tipHeight - gap;
    if (top < topPad) top = y + gap;
    const maxTop = Math.max(topPad, height - tipHeight - bottomPad);
    top = Math.max(topPad, Math.min(top, maxTop));
    tooltip.style.left = `${Math.round(left)}px`;
    tooltip.style.top = `${Math.round(top)}px`;
  }, [atlas, hasBottomOverlay, positionVersion, selectedClusters, selection, underNavbar, viewportMode]);

  const tooltipInteractive = Boolean(selection
    && (selection.interactive || selection.pinned || selection.keyboard));
  const interaction = useWorldMapInteraction({
    hitsRef,
    drawnSizeRef,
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

  useLayoutEffect(() => {
    if (clusters.length || !hadKeyboardFocus || activePopover.peek() || hasOpenDialog(viewportRef.current)) return;
    if (document.activeElement === document.body || document.activeElement === keyboardRef.current) {
      canvasRef.current?.focus({ preventScroll: true });
    }
  }, [clusters.length, hadKeyboardFocus]);

  useLayoutEffect(() => {
    if (!selection || selectedClusters.length) return;
    const invoker = selection.keyboard && !keyboardRef.current?.hidden ? keyboardRef.current : canvasRef.current;
    const lostFocus = focusedRow && document.activeElement === document.body && !activePopover.peek()
      && !hasOpenDialog(viewportRef.current);
    interaction.closeSelection(lostFocus ? invoker ?? undefined : undefined);
  }, [selection, selectedClusters.length]);

  const keyboardName = keyboardCluster
    ? keyboardCluster.nodes.length > 1
      ? bilingual(lang, `${keyboardCluster.nodes[0]!.name} 等 ${keyboardCluster.nodes.length} 个节点`,
          `${keyboardCluster.nodes.length} nearby nodes including ${keyboardCluster.nodes[0]!.name}`)
      : keyboardCluster.nodes[0]!.name
    : bilingual(lang, '无地图节点', 'No map nodes');
  const canvas = <canvas id="world-map-canvas" ref={canvasRef} tabIndex={-1} role="img"
    aria-labelledby="world-map-title" class="sg-map-canvas"
    onPointerDown={interaction.onCanvasPointerDown}
    onPointerUp={interaction.onCanvasPointerUp}
    onPointerCancel={interaction.onCanvasPointerCancel}
    onPointerMove={interaction.onCanvasPointerMove}
    onPointerLeave={interaction.onCanvasPointerLeave}
    onClick={supportsNativeTactileSwitch() ? undefined : interaction.onCanvasClick}/>;
  const surface = supportsNativeTactileSwitch() ? <label class="absolute inset-0 block" onClick={interaction.onCanvasClick}>
    {canvas}
    <input {...NATIVE_SWITCH_PROPS} class="sg-tactile-switch" type="checkbox" tabIndex={-1} aria-hidden="true"/>
  </label> : canvas;

  const isAtlas = viewportMode === 'atlas';
  const viewportClass = isAtlas ? 'sg-atlas-viewport relative w-full'
    : viewportMode === 'standalone' ? 'relative h-[340px] w-full overflow-hidden rounded-lg sm:h-[400px]'
      : 'relative w-full overflow-hidden rounded-lg';

  return <div id="world-map-panel" data-slot="panel" data-atlas={isAtlas ? 'true' : undefined}
    class={isAtlas ? 'sg-atlas-map-panel relative flex w-full flex-col'
      : 'glass-panel relative flex flex-col overflow-hidden rounded-lg px-4 pt-4 pb-4'}>
    {isAtlas ? (
      <h2 id="world-map-title" class="sr-only">{t(lang, 'mapTitle')}</h2>
    ) : <div class="sg-panel-header mb-3 flex-wrap">
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 class="sg-panel-title">
          <Icon name="globe" class="sg-panel-title-icon"/>
          <span id="world-map-title" class="sg-panel-text">{t(lang, 'mapTitle')}</span>
        </h2>
      </div>
      <div class="sg-panel-meta flex items-center gap-3 whitespace-nowrap text-[11px] text-muted-foreground">
        {([['var(--sg-success)', 'online'], ['var(--sg-warn)', 'highLoad'], ['var(--sg-danger)', 'offline']] as const).map(([bg, key]) => (
          <span key={key} class="inline-flex items-center gap-2 whitespace-nowrap">
            <span class="sg-dot-6" style={{ background: bg }}/>
            <span class="sg-panel-text">{t(lang, key)}</span>
          </span>
        ))}
      </div>
    </div>}
    <div id="map-viewport" ref={viewportRef} data-viewport-mode={viewportMode} class={viewportClass}
      style={viewportMode === 'grid' ? { aspectRatio: '1024 / 473', maxHeight: '400px' } : undefined}>
      {isAtlas ? <div ref={scrollRef} class="sg-scroll-thin overflow-x-auto overscroll-x-contain">
        <div class="relative" style={{ width: atlas?.width, height: atlas?.height }}>{surface}</div>
      </div> : surface}
      <button id="map-keyboard-target" ref={keyboardRef} type="button" hidden={clusters.length === 0}
        class={`sg-map-keyboard bg-popover rounded-lg ${isAtlas ? (underNavbar ? 'top-14 left-1/2 -translate-x-1/2 z-30' : 'top-2 left-1/2 -translate-x-1/2 z-30') : 'bottom-2 left-2 z-10'}`}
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
        role={tooltipInteractive ? 'dialog' : 'tooltip'} data-pinned={String(selection.pinned)}
        aria-label={bilingual(lang, '节点详情', 'Node details')}
        class={`sg-map-tooltip bg-popover sg-scroll-thin rounded-lg ${tooltipInteractive ? 'pointer-events-auto' : 'pointer-events-none'}`}
        onPointerEnter={interaction.onTooltipPointerEnter}
        onPointerLeave={interaction.onTooltipPointerLeave}
        onFocusCapture={interaction.onTooltipFocus}
        onBlurCapture={interaction.onTooltipBlur}>
        <WorldMapTooltip nodes={selectedNodes} lang={lang} interactive={tooltipInteractive}
          touchMode={selection.touchMode || mobileAppMode} onSelect={interaction.selectTooltipNode}/>
      </div>}
    </div>
  </div>;
}

