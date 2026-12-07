import { useEffect, useRef, useState } from 'preact/hooks';
import {
  drawNetworkSlats,
  hitNetworkSlats,
  resizeNetworkCanvas,
  type NetworkSlatsHover,
  type NetworkSlatsMeta,
} from '../../canvas/network-slats';
import { formatRateParts, formatTrafficGB } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import type { LangCode, LiveNetworkFrame, NormalizedNode, ResolvedTheme } from '../../core/types';

export interface NetworkPanelProps {
  readonly nodes: readonly NormalizedNode[];
  readonly frames: readonly LiveNetworkFrame[];
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly showTotalTraffic: boolean;
  readonly class?: string;
}

interface NetworkTooltip {
  readonly left: number;
  readonly top: number;
  readonly text: string;
}

interface AxisLayout {
  readonly upMax: number;
  readonly downMax: number;
  readonly upTop: number;
  readonly upMid: number;
  readonly downTop: number;
  readonly downMid: number;
  readonly start: string;
  readonly end: string;
}

const EMPTY_HOVER: NetworkSlatsHover = { direction: null, column: -1 };

function sameHover(left: NetworkSlatsHover, right: NetworkSlatsHover): boolean {
  return left.direction === right.direction && left.column === right.column;
}

function axisLayout(meta: NetworkSlatsMeta): AxisLayout {
  return {
    upMax: meta.upMax,
    downMax: meta.downMax,
    upTop: meta.upBarTopY,
    upMid: meta.upBarMidY,
    downTop: meta.downBarTopY,
    downMid: meta.downBarMidY,
    start: meta.startLabel,
    end: meta.endLabel,
  };
}

export function NetworkPanel({
  nodes,
  frames,
  theme,
  lang,
  showTotalTraffic,
  class: className = 'glass-panel relative flex min-h-0 flex-col overflow-hidden rounded-lg',
}: NetworkPanelProps) {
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
    if (!canvas) return;
    let raf = 0;
    const draw = (): void => {
      raf = 0;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) {
        metaRef.current = null;
        return;
      }
      const context = resizeNetworkCanvas(canvas, rect.width, rect.height);
      if (!context) return;
      const input = renderInputRef.current;
      const meta = drawNetworkSlats(context, {
        width: rect.width,
        height: rect.height,
        topClearY: 60,
        frames: input.frames,
        theme: input.theme,
        hover: hoverRef.current,
      });
      metaRef.current = meta;
      setAxis(meta ? axisLayout(meta) : null);
    };
    const schedule = (): void => {
      if (raf) return;
      raf = requestAnimationFrame(draw);
    };
    scheduleRef.current = schedule;
    const clearHover = (): void => {
      if (hoverRef.current.direction === null && tooltip === null) return;
      hoverRef.current = EMPTY_HOVER;
      setTooltip(null);
      schedule();
    };
    const onPointerMove = (event: PointerEvent): void => {
      const meta = metaRef.current;
      if (!meta) return;
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const hover = hitNetworkSlats(x, y, meta);
      if (hover.direction === null) {
        clearHover();
        return;
      }
      const value = hover.direction === 'up'
        ? meta.upSamples[hover.column] : meta.downSamples[hover.column];
      const time = hover.direction === 'up'
        ? meta.upTimes[hover.column] : meta.downTimes[hover.column];
      const direction = hover.direction === 'up'
        ? bilingual(lang, '上行', 'Upload') : bilingual(lang, '下行', 'Download');
      const text = `${time || '—'} · ${direction} ${formatRateParts(value ?? 0).text}`;
      if (!sameHover(hoverRef.current, hover)) {
        hoverRef.current = hover;
        schedule();
      }
      setTooltip({
        left: Math.max(8, Math.min(x + 10, Math.max(8, rect.width - 150))),
        top: Math.max(8, Math.min(y + 10, Math.max(8, rect.height - 28))),
        text,
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(canvas);
    canvas.addEventListener('pointermove', onPointerMove, { passive: true });
    canvas.addEventListener('pointerleave', clearHover);
    canvas.addEventListener('pointercancel', clearHover);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      if (raf) cancelAnimationFrame(raf);
      observer?.disconnect();
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerleave', clearHover);
      canvas.removeEventListener('pointercancel', clearHover);
      window.removeEventListener('resize', schedule);
      scheduleRef.current = null;
    };
  }, [lang]);

  useEffect(() => {
    scheduleRef.current?.();
  }, [frames, theme]);

  return <div id="summary-bar" data-slot="panel" class={className}>
    <div id="network-traffic-cell" class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
      <canvas id="net-slats-canvas" ref={canvasRef}
        class="absolute inset-0 block h-full w-full cursor-crosshair"
        role="img" aria-label={bilingual(lang, '实时上行与下行网速图', 'Live upload and download chart')}
        aria-describedby={tooltip ? 'net-unified-tip' : undefined}
        data-tooltip={tooltip?.text}/>
      <div id="net-top-header" class="pointer-events-none relative z-10 flex flex-col gap-1 px-4 pt-3.5">
        <div class="sg-panel-header flex-wrap">
          <h2 class="sg-panel-title shrink-0">
            <svg aria-hidden="true" class="sg-panel-title-icon" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2"/>
            </svg>
            <span id="net-title-label" class="sg-panel-text">{t(lang, 'networkTitle')}</span>
          </h2>
          {showTotalTraffic && <span class="sg-panel-meta sg-panel-text block mono-num whitespace-nowrap text-[10px] sm:text-[10.5px]"
            style={{ color: 'var(--sg-subtle-fg)' }}>
            <span id="net-total-label">{t(lang, 'totalTraffic')}</span>{' '}
            <strong id="net-total-val" class="font-medium" style={{ color: 'var(--foreground)' }}>
              {nodes.length > 0 ? formatTrafficGB(totalTraffic) : '—'}
            </strong>
          </span>}
        </div>
        <RateRow direction="up" lang={lang} value={upParts.value} unit={upParts.unit}/>
      </div>
      {axis && <>
        <AxisTick top={axis.upTop} value={formatRateParts(axis.upMax).text}/>
        <AxisTick top={axis.upMid} value={formatRateParts(axis.upMax * 0.5).text}/>
        <div class="pointer-events-none absolute inset-x-0 z-10 flex items-center justify-between pl-4 mono-num text-[9px] leading-none"
          style={{ top: `${axis.upMid + 24}px`, color: 'var(--sg-subtle-fg)', textShadow: 'var(--sg-tick-shadow)' }}>
          <span>{axis.start}</span><span>{axis.end}</span>
        </div>
        <div class="pointer-events-none absolute inset-x-0 z-10 px-4"
          style={{ top: `${axis.downTop - 30}px` }}>
          <RateRow direction="down" lang={lang} value={downParts.value} unit={downParts.unit}/>
        </div>
        <AxisTick top={axis.downTop} value={formatRateParts(axis.downMax).text}/>
        <AxisTick top={axis.downMid} value={formatRateParts(axis.downMax * 0.5).text}/>
      </>}
      {tooltip && <div id="net-unified-tip" role="tooltip"
        class="bg-popover pointer-events-none absolute z-20 rounded-sm px-1.5 py-0.5 mono-num text-[9.5px] whitespace-nowrap"
        style={{ left: `${tooltip.left}px`, top: `${tooltip.top}px` }}>{tooltip.text}</div>}
    </div>
  </div>;
}

function RateRow({
  direction, lang, value, unit,
}: {
  readonly direction: 'up' | 'down';
  readonly lang: LangCode;
  readonly value: string;
  readonly unit: string;
}) {
  const label = direction === 'up'
    ? bilingual(lang, '上行', 'Upload') : bilingual(lang, '下行', 'Download');
  return <div class="flex items-baseline justify-between gap-2">
    <span class="whitespace-nowrap text-[10.5px]" style={{ color: 'var(--muted-foreground)' }}>
      {direction === 'up' ? '↑' : '↓'} {label}
    </span>
    <span class="mono-num whitespace-nowrap text-[11.5px] font-semibold">
      <span>{value}</span>{' '}
      <span class="text-[9.5px] font-normal" style={{ color: 'var(--sg-subtle-fg)' }}>{unit}</span>
    </span>
  </div>;
}

function AxisTick({ top, value }: { readonly top: number; readonly value: string }) {
  return <div class="pointer-events-none absolute inset-x-0 z-10 px-4 text-right mono-num text-[9px] leading-tight"
    style={{ top: `${top}px`, color: 'var(--sg-tick-fg)', textShadow: 'var(--sg-tick-shadow)' }}>
    <span>{value}</span>
  </div>;
}
