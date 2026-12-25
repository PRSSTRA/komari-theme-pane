import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  formatNetworkRateTick, resizeNetworkCanvas, SLAT_WIDTH,
  type NetworkDirection, type NetworkSlatsHover,
} from '../../canvas/network-slats';
import {
  drawNetworkAtlas, hitNetworkAtlas, layoutNetworkAtlas, measureNetworkTrackRects,
  type NetworkAtlasMeta, type NetworkAtlasTrackMeta,
} from '../../canvas/network-track';
import { formatRateParts, formatTrafficGB } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import type { LangCode, LiveNetworkFrame, ResolvedTheme } from '../../core/types';
import { liveNetworkWindowForLayout, observeLiveNetworkLayout } from '../../ui/live-network-layout';
import { Icon } from '../../ui/icons';

export interface NetworkAtlasPanelProps {
  readonly mode?: 'atlas' | 'hero' | 'detail';
  readonly active?: boolean;
  readonly keepBootstrapHeight?: boolean;
  readonly nodeId?: string | null;
  readonly upRate: number;
  readonly downRate: number;
  readonly totalUpGB: number;
  readonly totalDownGB: number;
  readonly hasNodes: boolean;
  readonly frames: readonly LiveNetworkFrame[];
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly class?: string;
}

interface AtlasTooltip {
  readonly direction: NetworkDirection;
  readonly anchorX: number;
  readonly width: number;
  readonly top: number;
  readonly text: string;
}

interface TrackAxisView {
  readonly max: number;
  readonly ticks: readonly [number, number];
  readonly startLabel: string;
  readonly endLabel: string;
  readonly startLeft: number;
  readonly rightInset: number;
}

interface AtlasAxisState {
  readonly up: TrackAxisView;
  readonly down: TrackAxisView;
}

const EMPTY_HOVER: NetworkSlatsHover = { direction: null, column: -1 };

function buildTrackView(track: NetworkAtlasTrackMeta): TrackAxisView {
  const maxStartLeft = Math.max(0, Math.round(track.rect.width - track.rightInset - 96));
  return {
    max: track.max,
    ticks: track.tickTops,
    startLabel: track.startLabel,
    endLabel: track.endLabel,
    startLeft: Math.max(0, Math.min(Math.round(track.startX), maxStartLeft)),
    rightInset: track.rightInset,
  };
}

function sameTrackView(left: TrackAxisView, right: TrackAxisView): boolean {
  return left.max === right.max
    && left.ticks[0] === right.ticks[0]
    && left.ticks[1] === right.ticks[1]
    && left.startLabel === right.startLabel
    && left.endLabel === right.endLabel
    && left.startLeft === right.startLeft
    && left.rightInset === right.rightInset;
}

export function NetworkAtlasPanel({
  mode = 'atlas',
  active = true,
  keepBootstrapHeight = false,
  nodeId = null,
  upRate,
  downRate,
  totalUpGB,
  totalDownGB,
  hasNodes,
  frames,
  theme,
  lang,
  class: className,
}: NetworkAtlasPanelProps) {
  const detail = mode === 'detail';
  const hero = mode === 'hero';
  const variantAttr = detail ? undefined : hero ? 'hero' : 'atlas';
  const prefix = detail ? 'dnet' : 'net';
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const upStageRef = useRef<HTMLDivElement>(null);
  const downStageRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef({ frames, theme, lang, keepBootstrapHeight, nodeId });
  const scheduleRef = useRef<(() => void) | null>(null);
  const [tooltip, setTooltip] = useState<AtlasTooltip | null>(null);
  const [axis, setAxis] = useState<AtlasAxisState | null>(null);
  inputRef.current = { frames, theme, lang, keepBootstrapHeight, nodeId };

  const upParts = formatRateParts(upRate);
  const downParts = formatRateParts(downRate);
  const totalText = hasNodes ? formatTrafficGB(totalUpGB + totalDownGB) : '—';
  const visibleTip = active ? tooltip : null;

  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!tip || !visibleTip) return;
    const { width, anchorX } = visibleTip;
    const tipWidth = tip.offsetWidth;
    const preferred = anchorX > width * 0.58 ? anchorX - tipWidth - 6 : anchorX + 6;
    const pad = detail ? 8 : 4;
    tip.style.left = `${Math.round(Math.max(pad, Math.min(width - tipWidth - pad, preferred)))}px`;
  }, [detail, visibleTip]);

  useEffect(() => {
    if (!active) return;
    if (detail) {
      setTooltip(null);
      setAxis(null);
    }
    const host = hostRef.current;
    const canvas = canvasRef.current;
    const upStage = upStageRef.current;
    const downStage = downStageRef.current;
    if (!host || !canvas || !upStage || !downStage) return;
    let raf = 0;
    let pointerMode: 'hover' | 'touch' | null = null;
    let clientX: number | null = null;
    let clientY = 0;
    let layout: { width: number; height: number; density?: string; lang: LangCode } | undefined;

    const resolveHover = (meta: NetworkAtlasMeta): NetworkSlatsHover => {
      if (clientX === null || pointerMode === null) return EMPTY_HOVER;
      if (pointerMode === 'hover' && canvas.ownerDocument.elementFromPoint(clientX, clientY) !== canvas) {
        return EMPTY_HOVER;
      }
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return EMPTY_HOVER;
      return hitNetworkAtlas(
        (clientX - rect.left) * meta.width / rect.width,
        (clientY - rect.top) * meta.height / rect.height,
        meta,
      );
    };

    const draw = (): void => {
      raf = 0;
      const input = inputRef.current;
      const width = host.offsetWidth || (detail ? 320 : 0);
      const density = host.ownerDocument.documentElement.dataset.density;
      const rawHeight = host.offsetHeight || (detail ? 320 : 0);
      const height = detail && input.keepBootstrapHeight && layout && layout.width === width
        && layout.density === density && layout.lang === input.lang
        ? layout.height : rawHeight;
      if (!layout || layout.width !== width || layout.height !== height
        || layout.density !== density || layout.lang !== input.lang) {
        layout = { width, height, density, lang: input.lang };
      }
      if (width < 120 || height < 80) {
        setTooltip(null);
        setAxis(null);
        return;
      }
      const context = resizeNetworkCanvas(canvas, width, height, undefined, detail);
      if (!context) return;
      const { upRect, downRect } = measureNetworkTrackRects(upStage, downStage, host, width, height);
      const meta = layoutNetworkAtlas({
        width, height, upRect, downRect, frames: input.frames,
        windowFrames: liveNetworkWindowForLayout(host.ownerDocument, detail ? width : upRect.width),
        nodeId: input.nodeId,
        edgeFade: hero,
      });
      if (!meta) {
        setTooltip(null);
        setAxis(null);
        return;
      }
      const hover = resolveHover(meta);
      drawNetworkAtlas(context, meta, input.theme, hover);
      const nextAxis: AtlasAxisState = { up: buildTrackView(meta.up), down: buildTrackView(meta.down) };
      setAxis((cur) => (cur && sameTrackView(cur.up, nextAxis.up)
        && sameTrackView(cur.down, nextAxis.down) ? cur : nextAxis));
      if (hover.direction === null || hover.column < 0) {
        setTooltip(null);
        return;
      }
      const direction = hover.direction;
      const track = direction === 'up' ? meta.up : meta.down;
      const value = track.samples[hover.column];
      const time = track.times[hover.column];
      const text = `${time || '—'} · ${direction === 'up' ? '↑' : '↓'} ${value == null ? '—' : formatRateParts(value).text}`;
      const absAnchorX = meta.originX + (track.colStart + hover.column) * meta.pitchX + SLAT_WIDTH * 0.5;
      const anchorX = detail ? absAnchorX : absAnchorX - track.rect.left;
      const tipWidth = detail ? width : track.rect.width;
      const top = detail
        ? Math.max(46, Math.round(track.barTopY - 4))
        : Math.max(2, Math.round(track.barTopY - track.rect.top - 4));
      setTooltip((cur) => (cur?.direction === direction && cur.text === text && cur.top === top
        && cur.anchorX === anchorX && cur.width === tipWidth
        ? cur : { direction, anchorX, width: tipWidth, top, text }));
    };

    const schedule = (): void => { if (!raf) raf = requestAnimationFrame(draw); };
    scheduleRef.current = schedule;
    const clearPointer = (): void => {
      if (clientX === null && pointerMode === null) return;
      clientX = null;
      pointerMode = null;
      setTooltip(null);
      schedule();
    };
    const onPointerDown = (event: PointerEvent): void => {
      if (event.pointerType !== 'touch') return;
      pointerMode = 'touch';
      clientX = event.clientX;
      clientY = event.clientY;
      schedule();
    };
    const onPointerMove = (event: PointerEvent): void => {
      if (detail && event.pointerType !== 'touch') return;
      pointerMode = event.pointerType === 'touch' ? 'touch' : 'hover';
      clientX = event.clientX;
      clientY = event.clientY;
      schedule();
    };
    const onMouseMove = (event: MouseEvent): void => {
      pointerMode = 'hover';
      clientX = event.clientX;
      clientY = event.clientY;
      schedule();
    };
    const onPointerUp = (): void => { if (pointerMode === 'touch') clearPointer(); };
    const onHoverLeave = (): void => { if (pointerMode === 'hover') clearPointer(); };
    const onScroll = (): void => { if (clientX !== null) schedule(); };
    const onDocumentPointerDown = (event: PointerEvent): void => {
      if (clientX !== null && event.target instanceof Node && !canvas.contains(event.target)) clearPointer();
    };

    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(host);
    observer?.observe(upStage);
    observer?.observe(downStage);
    const stopObservingLayout = observeLiveNetworkLayout(host, observer, schedule);
    canvas.addEventListener('pointerdown', onPointerDown, { passive: true });
    canvas.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('pointerup', onPointerUp, { passive: true });
    canvas.addEventListener('pointercancel', clearPointer);
    if (detail) {
      canvas.addEventListener('mousemove', onMouseMove);
      canvas.addEventListener('mouseleave', onHoverLeave);
      canvas.ownerDocument.addEventListener('scroll', onScroll, true);
    } else {
      canvas.addEventListener('pointerleave', onHoverLeave);
      window.addEventListener('resize', schedule);
    }
    canvas.ownerDocument.addEventListener('pointerdown', onDocumentPointerDown, { passive: true });
    schedule();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      stopObservingLayout();
      observer?.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointercancel', clearPointer);
      if (detail) {
        canvas.removeEventListener('mousemove', onMouseMove);
        canvas.removeEventListener('mouseleave', onHoverLeave);
        canvas.ownerDocument.removeEventListener('scroll', onScroll, true);
      } else {
        canvas.removeEventListener('pointerleave', onHoverLeave);
        window.removeEventListener('resize', schedule);
      }
      canvas.ownerDocument.removeEventListener('pointerdown', onDocumentPointerDown);
      scheduleRef.current = null;
    };
  }, [active, detail, hero, nodeId]);

  useEffect(() => { if (active) scheduleRef.current?.(); }, [active, frames, theme, lang, keepBootstrapHeight, nodeId]);

  const tracks = [
    { direction: 'up' as const, axisPrefix: 'upload', arrow: '↑', label: bilingual(lang, '上行', 'Upload'), parts: upParts, totalGB: totalUpGB, stageRef: upStageRef, axis: axis?.up ?? null },
    { direction: 'down' as const, axisPrefix: 'download', arrow: '↓', label: bilingual(lang, '下行', 'Download'), parts: downParts, totalGB: totalDownGB, stageRef: downStageRef, axis: axis?.down ?? null },
  ];

  return (
    <div id={detail ? 'detail-net-cell' : 'summary-bar'} ref={hostRef}
      data-slot={detail ? undefined : 'panel'} data-network-variant={variantAttr}
      class={className ?? (detail
        ? 'glass-panel sg-net-atlas sg-net-detail relative flex min-h-[320px] flex-col overflow-hidden rounded-lg [html[data-density=roomy]_&]:min-h-[344px]'
        : hero
          ? 'sg-net-atlas sg-net-hero relative flex min-w-0 flex-col overflow-hidden'
          : 'glass-panel sg-net-atlas relative flex min-w-0 flex-col overflow-hidden rounded-lg')}>
      <canvas id={detail ? 'detail-net-canvas' : 'net-slats-canvas'} ref={canvasRef}
        class="sg-net-canvas sg-net-track-canvas absolute inset-0"
        role={detail ? undefined : 'img'} aria-hidden={detail ? 'true' : undefined}
        aria-label={detail ? undefined : bilingual(lang, '实时上行与下行网速图', 'Live upload and download chart')}
        aria-describedby={!detail && visibleTip ? 'net-unified-tip' : undefined}
        data-tooltip={!detail ? visibleTip?.text : undefined} />
      <div id={`${prefix}-top-header`} class="sg-net-atlas-header pointer-events-none relative z-10">
        <div class={detail ? 'sg-detail-header flex-wrap' : 'sg-panel-header flex-wrap'}>
          <h2 class={detail ? 'sg-detail-title h-8 shrink-0' : 'sg-panel-title shrink-0'}>
            <Icon name="activity" class="sg-panel-title-icon" />
            <span id={detail ? undefined : 'net-title-label'} class={detail ? undefined : 'sg-panel-text'}>
              {t(lang, 'networkTitle')}
            </span>
          </h2>
          <span class="sg-panel-meta sg-panel-text mono-num inline-flex items-baseline gap-1.5 whitespace-nowrap text-[11px]"
            style={{ color: 'var(--sg-subtle-fg)' }}>
            <span id={detail ? undefined : 'net-total-label'}>{t(lang, 'totalTraffic')}</span>{' '}
            <strong id={`${prefix}-total-val`} class="font-semibold text-foreground">{totalText}</strong>
          </span>
        </div>
      </div>
      <div id={detail ? undefined : 'network-traffic-cell'} data-network-variant={variantAttr}
        class={`sg-net-atlas-tracks pointer-events-none relative z-10 ${detail ? 'sg-net-detail-tracks' : ''}`}>
        {tracks.map((track) => {
          const trackTip = !detail && visibleTip?.direction === track.direction ? visibleTip : null;
          return (
            <div key={track.direction} class="sg-net-track" data-network-track={track.direction}>
              <div class="sg-net-track-head">
                <div class="sg-net-track-primary">
                  <span id={`${prefix}-${track.direction}-label`} class="sg-net-track-dir">{`${track.arrow} ${track.label}`}</span>
                  <span class="sg-net-track-reading mono-num">
                    <span id={`${prefix}-${track.direction}-rate`} class="sg-net-track-rate font-semibold text-foreground">{track.parts.value}</span>{' '}
                    <span id={`${prefix}-${track.direction}-unit`} class="sg-net-track-unit">{track.parts.unit}</span>
                  </span>
                </div>
                <span id={`${prefix}-${track.direction}-total`} class="sg-net-track-total mono-num">
                  {hasNodes ? `${track.arrow} ${formatTrafficGB(track.totalGB)}` : '—'}
                </span>
              </div>
              <div ref={track.stageRef} data-network-track-stage={track.direction} class="sg-net-track-stage relative">
                {track.axis && <>
                  <div id={`${prefix}-${track.direction}-ymax-row`} data-axis={detail ? `${track.axisPrefix}-value` : undefined}
                    class="sg-net-track-axis-y mono-num" style={{ top: track.axis.ticks[0] }}>
                    <span id={`${prefix}-${track.direction}-ymax`}>{formatNetworkRateTick(track.axis.max)}</span>
                  </div>
                  <div id={`${prefix}-${track.direction}-ymid-row`} data-axis={detail ? `${track.axisPrefix}-value` : undefined}
                    class="sg-net-track-axis-y mono-num" style={{ top: track.axis.ticks[1] }}>
                    <span id={`${prefix}-${track.direction}-ymid`}>{formatNetworkRateTick(track.axis.max * 0.5)}</span>
                  </div>
                </>}
                {trackTip && (
                  <div id="net-unified-tip" ref={tipRef} role="tooltip"
                    class="sg-net-tip sg-net-track-tip bg-popover mono-num rounded-sm" style={{ top: trackTip.top }}>
                    {trackTip.text}
                  </div>
                )}
              </div>
              {track.axis && (
                <div id={`${prefix}-${track.direction}-x-row`} data-axis={detail ? `${track.axisPrefix}-time` : undefined}
                  class="sg-net-track-axis-x mono-num">
                  <span id={`${prefix}-${track.direction}-xstart`} class="sg-net-track-xstart" style={{ left: `${track.axis.startLeft}px` }}>
                    {track.axis.startLabel}
                  </span>
                  <span id={`${prefix}-${track.direction}-xend`} class="sg-net-track-xend" style={{ right: `${track.axis.rightInset}px` }}>
                    {track.axis.endLabel}
                  </span>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {detail && (
        <div ref={tipRef} id="dnet-tip"
          class={`sg-net-tip bg-popover mono-num z-20 rounded-sm ${visibleTip ? '' : 'hidden'}`}
          style={{ top: visibleTip?.top }}>
          {visibleTip?.text}
        </div>
      )}
    </div>
  );
}
