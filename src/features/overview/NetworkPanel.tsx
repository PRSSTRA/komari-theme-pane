import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  drawNetworkSlats,
  formatNetworkRateTick,
  hitNetworkSlats,
  networkTimeAxis,
  networkValueTickTops,
  resizeNetworkCanvas,
  type NetworkDirection,
  type NetworkSlatsHover,
  type NetworkSlatsMeta,
  type NetworkTimeAxis,
} from '../../canvas/network-slats';
import { formatRateParts, formatTrafficGB } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import { sumNetwork } from '../../core/live-network';
import type { LangCode, LiveNetworkFrame, NormalizedNode, ResolvedTheme } from '../../core/types';
import { liveNetworkWindowForLayout, observeLiveNetworkLayout } from '../../ui/live-network-layout';
import { Icon } from '../../ui/icons';
import { NetworkAtlasPanel } from './NetworkAtlasPanel';

export interface NetworkPanelProps {
  readonly nodes: readonly NormalizedNode[];
  readonly frames: readonly LiveNetworkFrame[];
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly variant?: 'panel' | 'atlas' | 'hero';
  readonly class?: string;
}

interface NetworkTooltip {
  readonly anchorX: number;
  readonly width: number;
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

function axisLayout(meta: NetworkSlatsMeta, topClearY: number, downHeaderHeight: number): AxisLayout {
  return {
    upMax: meta.upMax,
    downMax: meta.downMax,
    upTicks: networkValueTickTops(meta.upBarTopY, meta.upBarMidY, topClearY),
    downTicks: networkValueTickTops(
      meta.downBarTopY,
      meta.downBarMidY,
      meta.downHeaderY + Math.max(18, downHeaderHeight + 2),
    ),
    upTime: networkTimeAxis(meta, 'up'),
    downTime: networkTimeAxis(meta, 'down'),
    downHeaderY: meta.downHeaderY,
  };
}

function NetworkCardPanel({
  nodes,
  frames,
  theme,
  lang,
  class: className,
}: Omit<NetworkPanelProps, 'variant'>) {
  const cellRef = useRef<HTMLDivElement>(null);
  const topHeaderRef = useRef<HTMLDivElement>(null);
  const downHeaderRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const renderInputRef = useRef({ frames, theme });
  const scheduleRef = useRef<(() => void) | null>(null);
  const [tooltip, setTooltip] = useState<NetworkTooltip | null>(null);
  const [axis, setAxis] = useState<AxisLayout | null>(null);
  renderInputRef.current = { frames, theme };

  const totals = sumNetwork(nodes);
  const upParts = formatRateParts(totals.up);
  const downParts = formatRateParts(totals.down);
  const totalText = nodes.length > 0 ? formatTrafficGB(totals.totalUp + totals.totalDown) : '—';

  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!tip || !tooltip) return;
    const { width, anchorX } = tooltip;
    const tipWidth = tip.offsetWidth;
    const preferred = anchorX > width * 0.58 ? anchorX - tipWidth - 6 : anchorX + 6;
    const left = Math.max(8, Math.min(width - tipWidth - 8, preferred));
    tip.style.left = `${Math.round(left)}px`;
  }, [tooltip]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const cell = cellRef.current;
    const topHeader = topHeaderRef.current;
    const downHeader = downHeaderRef.current;
    if (!canvas || !cell || !topHeader || !downHeader) return;
    let raf = 0;
    let clientX: number | null = null;
    let clientY = 0;
    let hover = EMPTY_HOVER;

    const pointerOnCanvas = (): DOMRect | null => {
      if (clientX === null || canvas.ownerDocument.elementFromPoint(clientX, clientY) !== canvas) return null;
      const rect = canvas.getBoundingClientRect();
      return rect.width >= 1 && rect.height >= 1 ? rect : null;
    };

    const resolveDrawHover = (meta: NetworkSlatsMeta): NetworkSlatsHover => {
      const rect = pointerOnCanvas();
      hover = rect
        ? hitNetworkSlats(
          (clientX! - rect.left) * meta.width / rect.width,
          (clientY - rect.top) * meta.height / rect.height,
          meta,
        )
        : EMPTY_HOVER;
      return hover;
    };

    const draw = (): void => {
      raf = 0;
      const width = cell.offsetWidth;
      const height = cell.offsetHeight;
      if (width < 10 || height < 10) {
        setTooltip(null);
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
        hover: resolveDrawHover,
      });
      if (!meta || hover.direction === null) {
        setTooltip(null);
      } else {
        const { column } = hover;
        const isUp = hover.direction === 'up';
        const value = (isUp ? meta.upSamples : meta.downSamples)[column];
        const time = (isUp ? meta.upTimes : meta.downTimes)[column];
        const text = `${time || '—'} · ${isUp ? '↑' : '↓'} ${value == null ? '—' : formatRateParts(value).text}`;
        const anchorX = meta.originX + column * meta.pitchX + meta.slatWidth * 0.5;
        const top = isUp
          ? Math.max(46, Math.round(meta.upBarTopY - 4))
          : Math.max(meta.downHeaderY + 20, Math.round(meta.downBarTopY - 4));
        setTooltip((cur) => (cur?.text === text && cur.top === top && cur.anchorX === anchorX
          && cur.width === width ? cur : { anchorX, width, top, text }));
      }
      setAxis(meta ? axisLayout(meta, topClearY, downHeader.offsetHeight) : null);
    };

    const schedule = (): void => {
      if (!raf) raf = requestAnimationFrame(draw);
    };
    scheduleRef.current = schedule;
    const clearHover = (): void => {
      clientX = null;
      setTooltip(null);
      schedule();
    };
    const onPointerMove = (event: PointerEvent): void => {
      if (event.pointerType === 'touch') return;
      clientX = event.clientX;
      clientY = event.clientY;
      schedule();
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

  const rateRow = (dir: NetworkDirection, value: string, unit: string) => (
    <div class="flex items-baseline justify-between gap-2">
      <span id={`net-${dir}-label`} class="whitespace-nowrap text-[10.5px] text-muted-foreground">
        {dir === 'up' ? `↑ ${bilingual(lang, '上行', 'Upload')}` : `↓ ${bilingual(lang, '下行', 'Download')}`}
      </span>
      <span class="mono-num whitespace-nowrap text-[11.5px] font-semibold">
        <span id={`net-${dir}-rate`}>{value}</span>{' '}
        <span id={`net-${dir}-unit`} class="text-[9.5px] font-normal" style={{ color: 'var(--sg-subtle-fg)' }}>
          {unit}
        </span>
      </span>
    </div>
  );

  return (
    <div
      id="summary-bar"
      data-slot="panel"
      class={className ?? 'glass-panel relative flex min-h-0 flex-col overflow-hidden rounded-lg'}
    >
      <div id="network-traffic-cell" ref={cellRef} class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <canvas
          id="net-slats-canvas"
          ref={canvasRef}
          class="sg-net-canvas absolute inset-0"
          role="img"
          aria-label={bilingual(lang, '实时上行与下行网速图', 'Live upload and download chart')}
          aria-describedby={tooltip ? 'net-unified-tip' : undefined}
          data-tooltip={tooltip?.text}
        />
        <div id="net-top-header" ref={topHeaderRef} class="pointer-events-none relative z-10 flex flex-col gap-1 px-4 pt-3.5">
          <div class="sg-panel-header flex-wrap">
            <h2 class="sg-panel-title shrink-0">
              <Icon name="activity" class="sg-panel-title-icon" />
              <span id="net-title-label" class="sg-panel-text">{t(lang, 'networkTitle')}</span>
            </h2>
            <span
              class="sg-panel-meta sg-panel-text block mono-num whitespace-nowrap text-[10px] sm:text-[10.5px]"
              style={{ color: 'var(--sg-subtle-fg)' }}
            >
              <span id="net-total-label">{t(lang, 'totalTraffic')}</span>{' '}
              <strong id="net-total-val" class="font-medium text-foreground">{totalText}</strong>
            </span>
          </div>
          {rateRow('up', upParts.value, upParts.unit)}
        </div>
        <div
          id="net-down-header"
          ref={downHeaderRef}
          class="pointer-events-none absolute inset-x-0 z-10 px-4"
          style={{ top: axis?.downHeaderY, visibility: axis ? undefined : 'hidden' }}
        >
          {rateRow('down', downParts.value, downParts.unit)}
        </div>
        {axis && (
          <>
            {([
              ['net-up-ymax', axis.upTicks[0], axis.upMax],
              ['net-up-ymid', axis.upTicks[1], axis.upMax * 0.5],
              ['net-down-ymax', axis.downTicks[0], axis.downMax],
              ['net-down-ymid', axis.downTicks[1], axis.downMax * 0.5],
            ] as const).map(([id, top, val]) => (
              <div key={id} id={`${id}-row`} class="sg-net-axis-y mono-num" style={{ top }}>
                <span id={id}>{formatNetworkRateTick(val)}</span>
              </div>
            ))}
            {([['up', axis.upTime], ['down', axis.downTime]] as const).map(([dir, timeAxis]) => (
              <div
                key={dir}
                id={`net-${dir}-x-row`}
                class="sg-net-axis-x mono-num"
                style={{ top: Math.round(timeAxis.baselineY + 7), insetInlineEnd: `${timeAxis.rightInset}px` }}
              >
                <span id={`net-${dir}-xstart`}>{timeAxis.startLabel}</span>
                <span id={`net-${dir}-xend`}>{timeAxis.endLabel}</span>
              </div>
            ))}
          </>
        )}
        {tooltip && (
          <div
            id="net-unified-tip"
            ref={tipRef}
            role="tooltip"
            class="sg-net-tip bg-popover mono-num z-20 rounded-sm"
            style={{ top: tooltip.top }}
          >
            {tooltip.text}
          </div>
        )}
      </div>
    </div>
  );
}

export function NetworkPanel(props: NetworkPanelProps) {
  if (props.variant === 'atlas' || props.variant === 'hero') {
    const totals = sumNetwork(props.nodes);
    return (
      <NetworkAtlasPanel
        mode={props.variant}
        upRate={totals.up}
        downRate={totals.down}
        totalUpGB={totals.totalUp}
        totalDownGB={totals.totalDown}
        hasNodes={props.nodes.length > 0}
        frames={props.frames}
        theme={props.theme}
        lang={props.lang}
        class={props.class}
      />
    );
  }
  return <NetworkCardPanel {...props} />;
}
