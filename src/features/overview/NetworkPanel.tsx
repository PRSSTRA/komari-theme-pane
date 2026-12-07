import { useEffect, useRef, useState } from 'preact/hooks';
import {
  drawNetworkSlats,
  formatNetworkRateTick,
  hitNetworkSlats,
  networkTimeAxis,
  networkValueTickTops,
  resizeNetworkCanvas,
  type NetworkSlatsHover,
  type NetworkDirection,
  type NetworkTimeAxis,
  type NetworkSlatsMeta,
} from '../../canvas/network-slats';
import { formatRateParts, formatTrafficGB } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import type { LangCode, LiveNetworkFrame, NormalizedNode, ResolvedTheme } from '../../core/types';
import { liveNetworkWindowForLayout, observeLiveNetworkLayout } from '../../ui/live-network-layout';

export interface NetworkPanelProps {
  readonly nodes: readonly NormalizedNode[];
  readonly frames: readonly LiveNetworkFrame[];
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly class?: string;
}

interface NetworkTooltip {
  readonly anchorX: number;
  readonly alignLeft: boolean;
  readonly top: number;
  readonly text: string;
}

interface AxisLayout {
  readonly upMax: number;
  readonly downMax: number;
  readonly upTicks: readonly [number, number];
  readonly downTicks: readonly [number, number];
  readonly upTime: NetworkTimeAxis;
  readonly downTime: NetworkTimeAxis;
  readonly downHeaderY: number;
}

const EMPTY_HOVER: NetworkSlatsHover = { direction: null, column: -1 };

function sameHover(left: NetworkSlatsHover, right: NetworkSlatsHover): boolean {
  return left.direction === right.direction && left.column === right.column;
}

function axisLayout(meta: NetworkSlatsMeta, topClearY: number, downHeaderHeight: number): AxisLayout {
  return {
    upMax: meta.upMax,
    downMax: meta.downMax,
    upTicks: networkValueTickTops(meta.upBarTopY, meta.upBarMidY, topClearY),
    downTicks: networkValueTickTops(meta.downBarTopY, meta.downBarMidY,
      meta.downHeaderY + Math.max(18, downHeaderHeight + 2)),
    upTime: networkTimeAxis(meta, 'up'),
    downTime: networkTimeAxis(meta, 'down'),
    downHeaderY: meta.downHeaderY,
  };
}

export function NetworkPanel({
  nodes,
  frames,
  theme,
  lang,
  class: className = 'glass-panel relative flex min-h-0 flex-col overflow-hidden rounded-lg',
}: NetworkPanelProps) {
  const cellRef = useRef<HTMLDivElement>(null);
  const topHeaderRef = useRef<HTMLDivElement>(null);
  const downHeaderRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const metaRef = useRef<NetworkSlatsMeta | null>(null);
  const hoverRef = useRef<NetworkSlatsHover>(EMPTY_HOVER);
  const renderInputRef = useRef({ frames, theme });
  const scheduleRef = useRef<(() => void) | null>(null);
  const [tooltip, setTooltip] = useState<NetworkTooltip | null>(null);
  const [axis, setAxis] = useState<AxisLayout | null>(null);
  renderInputRef.current = { frames, theme };

  const online = nodes.filter((node) => node.online);
  const up = online.reduce((total, node) => total + node.netOut, 0);
  const down = online.reduce((total, node) => total + node.netIn, 0);
  const totalTraffic = nodes.reduce(
    (total, node) => total + node.totalUpGB + node.totalDownGB,
    0,
  );
  const upParts = formatRateParts(up);
  const downParts = formatRateParts(down);

  useEffect(() => {
    const canvas = canvasRef.current;
    const cell = cellRef.current;
    const topHeader = topHeaderRef.current;
    const downHeader = downHeaderRef.current;
    if (!canvas || !cell || !topHeader || !downHeader) return;
    let raf = 0;
    const draw = (): void => {
      raf = 0;
      const width = cell.offsetWidth;
      const height = cell.offsetHeight;
      if (width < 10 || height < 10) {
        metaRef.current = null;
        setAxis(null);
        return;
      }
      const context = resizeNetworkCanvas(canvas, width, height, undefined, false);
      if (!context) return;
      const input = renderInputRef.current;
      const topClearY = topHeader.offsetTop + topHeader.offsetHeight + 4;
      const meta = drawNetworkSlats(context, {
        width,
        height,
        topClearY,
        frames: input.frames,
        windowFrames: liveNetworkWindowForLayout(cell.ownerDocument, width),
        theme: input.theme,
        hover: hoverRef.current,
      });
      metaRef.current = meta;
      setAxis(meta ? axisLayout(meta, topClearY, downHeader.offsetHeight) : null);
    };
    const schedule = (): void => {
      if (raf) return;
      raf = requestAnimationFrame(draw);
    };
    scheduleRef.current = schedule;
    const clearHover = (): void => {
      hoverRef.current = EMPTY_HOVER;
      setTooltip(null);
      schedule();
    };
    const onPointerMove = (event: PointerEvent): void => {
      const meta = metaRef.current;
      if (!meta) return;
      const rect = canvas.getBoundingClientRect();
      const x = (event.clientX - rect.left) * meta.width / rect.width;
      const y = (event.clientY - rect.top) * meta.height / rect.height;
      const hover = hitNetworkSlats(x, y, meta);
      if (hover.direction === null) {
        clearHover();
        return;
      }
      const value = hover.direction === 'up'
        ? meta.upSamples[hover.column] : meta.downSamples[hover.column];
      const time = hover.direction === 'up'
        ? meta.upTimes[hover.column] : meta.downTimes[hover.column];
      const isUp = hover.direction === 'up';
      const text = `${time || '—'} · ${isUp ? '↑' : '↓'} ${value == null ? '—' : formatRateParts(value).text}`;
      if (!sameHover(hoverRef.current, hover)) {
        hoverRef.current = hover;
        schedule();
      }
      const barCenter = meta.originX + hover.column * meta.pitchX + meta.slatWidth * 0.5;
      const alignLeft = barCenter > meta.width * 0.58;
      setTooltip({
        anchorX: Math.round(barCenter + (alignLeft ? -6 : 6)),
        alignLeft,
        top: isUp ? Math.max(46, Math.round(meta.upBarTopY - 4))
          : Math.max(meta.downHeaderY + 20, Math.round(meta.downBarTopY - 4)),
        text,
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(cell);
    observer?.observe(topHeader);
    observer?.observe(downHeader);
    const stopObservingLayout = observeLiveNetworkLayout(cell, observer, schedule);
    canvas.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('pointerleave', clearHover);
    canvas.addEventListener('pointercancel', clearHover);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      stopObservingLayout();
      observer?.disconnect();
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', clearHover);
      canvas.removeEventListener('pointercancel', clearHover);
      window.removeEventListener('resize', schedule);
      scheduleRef.current = null;
    };
  }, []);

  useEffect(() => {
    scheduleRef.current?.();
  }, [frames, theme]);

  return <div id="summary-bar" data-slot="panel" class={className}>
    <div id="network-traffic-cell" ref={cellRef} class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <canvas id="net-slats-canvas" ref={canvasRef}
        class="absolute inset-0 block h-full w-full cursor-crosshair"
        role="img" aria-label={bilingual(lang, '实时上行与下行网速图', 'Live upload and download chart')}
        aria-describedby={tooltip ? 'net-unified-tip' : undefined}
        data-tooltip={tooltip?.text}/>
      <div id="net-top-header" ref={topHeaderRef} class="pointer-events-none relative z-10 flex flex-col gap-1 px-4 pt-3.5">
        <div class="sg-panel-header flex-wrap">
          <h2 class="sg-panel-title shrink-0">
            <svg aria-hidden="true" class="sg-panel-title-icon" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2"/>
            </svg>
            <span id="net-title-label" class="sg-panel-text">{t(lang, 'networkTitle')}</span>
          </h2>
          <span class="sg-panel-meta sg-panel-text block mono-num whitespace-nowrap text-[10px] sm:text-[10.5px]"
            style={{ color: 'var(--sg-subtle-fg)' }}>
            <span id="net-total-label">{t(lang, 'totalTraffic')}</span>{' '}
            <strong id="net-total-val" class="font-medium" style={{ color: 'var(--foreground)' }}>
              {nodes.length > 0 ? formatTrafficGB(totalTraffic) : '—'}
            </strong>
          </span>
        </div>
        <RateRow direction="up" lang={lang} value={upParts.value} unit={upParts.unit}/>
      </div>
      <div id="net-down-header" ref={downHeaderRef} class="pointer-events-none absolute inset-x-0 z-10 px-4"
        style={{ top: axis?.downHeaderY, visibility: axis ? undefined : 'hidden' }}>
        <RateRow direction="down" lang={lang} value={downParts.value} unit={downParts.unit}/>
      </div>
      {axis && <>
        <AxisTick id="net-up-ymax" top={axis.upTicks[0]} value={axis.upMax}/>
        <AxisTick id="net-up-ymid" top={axis.upTicks[1]} value={axis.upMax * 0.5}/>
        <TimeAxis direction="up" axis={axis.upTime}/>
        <AxisTick id="net-down-ymax" top={axis.downTicks[0]} value={axis.downMax}/>
        <AxisTick id="net-down-ymid" top={axis.downTicks[1]} value={axis.downMax * 0.5}/>
        <TimeAxis direction="down" axis={axis.downTime}/>
      </>}
      {tooltip && <div id="net-unified-tip" role="tooltip"
        class="bg-popover pointer-events-none absolute z-20 rounded-sm px-1.5 py-0.5 mono-num text-[9.5px] whitespace-nowrap"
        style={{ left: tooltip.anchorX, top: tooltip.top, transform: tooltip.alignLeft ? 'translateX(-100%)' : undefined }}>{tooltip.text}</div>}
    </div>
  </div>;
}

function RateRow({
  direction, lang, value, unit,
}: {
  readonly direction: NetworkDirection;
  readonly lang: LangCode;
  readonly value: string;
  readonly unit: string;
}) {
  const label = direction === 'up'
    ? bilingual(lang, '上行', 'Upload') : bilingual(lang, '下行', 'Download');
  return <div class="flex items-baseline justify-between gap-2">
    <span id={`net-${direction}-label`} class="whitespace-nowrap text-[10.5px]" style={{ color: 'var(--muted-foreground)' }}>
      {direction === 'up' ? '↑' : '↓'} {label}
    </span>
    <span class="mono-num whitespace-nowrap text-[11.5px] font-semibold">
      <span id={`net-${direction}-rate`}>{value}</span>{' '}
      <span id={`net-${direction}-unit`} class="text-[9.5px] font-normal" style={{ color: 'var(--sg-subtle-fg)' }}>{unit}</span>
    </span>
  </div>;
}

function TimeAxis({ direction, axis }: { readonly direction: NetworkDirection; readonly axis: NetworkTimeAxis }) {
  return <div id={`net-${direction}-x-row`} class="pointer-events-none absolute inset-x-0 z-10 flex items-center justify-between pl-4 mono-num text-[9px] leading-none"
    style={{ top: Math.round(axis.baselineY + 7), insetInlineEnd: `${axis.rightInset}px`, color: 'var(--sg-subtle-fg)', textShadow: 'var(--sg-tick-shadow)' }}>
    <span id={`net-${direction}-xstart`}>{axis.startLabel}</span>
    <span id={`net-${direction}-xend`}>{axis.endLabel}</span>
  </div>;
}

function AxisTick({ id, top, value }: { readonly id: string; readonly top: number; readonly value: number }) {
  return <div id={`${id}-row`} class="pointer-events-none absolute inset-x-0 z-10 px-4 text-right mono-num text-[9px] leading-tight"
    style={{ top, color: 'var(--sg-tick-fg)', textShadow: 'var(--sg-tick-shadow)' }}>
    <span id={id}>{formatNetworkRateTick(value)}</span>
  </div>;
}
