import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { drawNetworkSlats, networkColumnAtX, resizeNetworkCanvas, type NetworkSlatsHover, type NetworkSlatsMeta } from '../../canvas/network-slats';
import { formatRate, formatRateParts, formatTrafficGB } from '../../core/format';
import { bilingual } from '../../core/i18n';
import type { LangCode, LiveNetworkFrame, NormalizedNode, ResolvedTheme } from '../../core/types';
import { liveNetworkWindowForLayout, observeLiveNetworkLayout } from '../../ui/live-network-layout';
import { Icon } from '../../ui/icons';

export interface DetailLiveNetCardProps {
  readonly active: boolean;
  readonly node: NormalizedNode;
  readonly frames: readonly LiveNetworkFrame[];
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly keepBootstrapHeight?: boolean;
}

interface HoverReadout { readonly anchor: number; readonly width: number; readonly top: number; readonly text: string }
const NO_HIT: NetworkSlatsHover = { direction: null, column: -1 };
interface NetworkAxis {
  readonly signature: string;
  readonly upMax: string;
  readonly upMid: string;
  readonly downMax: string;
  readonly downMid: string;
  readonly start: string;
  readonly end: string;
  readonly upMaxTop: number;
  readonly upMidTop: number;
  readonly upTimeTop: number;
  readonly downHeaderTop: number;
  readonly downMaxTop: number;
  readonly downMidTop: number;
  readonly downTimeTop: number;
  readonly rightInset: number;
}

function compactRate(mebibytes: number): string {
  if (!Number.isFinite(mebibytes) || mebibytes <= 0) return '0';
  const bytes = mebibytes * 1024 ** 2;
  if (bytes < 1024) return `${Math.round(bytes)}B`;
  const power = Math.min(3, Math.floor(Math.log2(bytes) / 10));
  const value = bytes / 1024 ** power;
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)}${' KMG'[power]}`;
}

function buildAxis(meta: NetworkSlatsMeta, topClearY: number, downHeaderHeight: number): NetworkAxis {
  const upMaxTop = Math.max(topClearY, meta.upBarTopY - 11);
  const downClear = meta.downHeaderY + Math.max(18, downHeaderHeight + 2);
  const downMaxTop = Math.max(downClear, meta.downBarTopY - 11);
  const axis = {
    upMax: compactRate(meta.upMax),
    upMid: compactRate(meta.upMax * 0.5),
    downMax: compactRate(meta.downMax),
    downMid: compactRate(meta.downMax * 0.5),
    start: meta.startLabel,
    end: meta.endLabel,
    upMaxTop,
    upMidTop: Math.max(upMaxTop + 13, meta.upBarMidY - 11),
    upTimeTop: Math.round(meta.upBaseLineY + 7),
    downHeaderTop: meta.downHeaderY,
    downMaxTop,
    downMidTop: Math.max(downMaxTop + 13, meta.downBarMidY - 11),
    downTimeTop: Math.round(meta.downBaseLineY + 7),
    rightInset: meta.width - meta.guideEndX,
  };
  return { ...axis, signature: Object.values(axis).join(':') };
}

export function DetailLiveNetCard({ active, node, frames, theme, lang, keepBootstrapHeight }: DetailLiveNetCardProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const topHeaderRef = useRef<HTMLDivElement>(null);
  const downHeaderRef = useRef<HTMLDivElement>(null);
  const tipRef = useRef<HTMLDivElement>(null);
  const modelRef = useRef({ frames, theme, lang, keepBootstrapHeight });
  const latestRef = useRef(frames.at(-1)?.byNode.get(node.uuid));
  const scheduleRef = useRef<(() => void) | null>(null);
  const [hover, setHover] = useState<HoverReadout | null>(null);
  const [axis, setAxis] = useState<NetworkAxis | null>(null);
  modelRef.current = { frames, theme, lang, keepBootstrapHeight };
  if (active) latestRef.current = frames.at(-1)?.byNode.get(node.uuid);
  const upParts = formatRateParts(node.online ? (latestRef.current?.up ?? node.netOut) : 0);
  const downParts = formatRateParts(node.online ? (latestRef.current?.down ?? node.netIn) : 0);
  const visibleHover = active ? hover : null;

  useLayoutEffect(() => {
    const tip = tipRef.current;
    if (!tip || !visibleHover) return;
    const { anchor, width } = visibleHover;
    const tipWidth = tip.offsetWidth;
    const left = anchor > width * 0.58 ? anchor - tipWidth - 6 : anchor + 6;
    tip.style.left = `${Math.round(Math.max(8, Math.min(width - tipWidth - 8, left)))}px`;
  }, [visibleHover]);

  useEffect(() => {
    if (!active) return;
    setHover(null);
    setAxis(null);
    const host = hostRef.current;
    const canvas = canvasRef.current;
    const topHeader = topHeaderRef.current;
    const downHeader = downHeaderRef.current;
    if (!host || !canvas || !topHeader || !downHeader) return;
    let frame = 0;
    let clientX: number | null = null;
    let clientY = 0;
    let hit = NO_HIT;
    let layout: { width: number; height: number; density?: string; lang: LangCode } | undefined;
    const resolveHover = (meta: NetworkSlatsMeta): NetworkSlatsHover => {
      if (clientX === null || canvas.ownerDocument.elementFromPoint(clientX, clientY) !== canvas) return NO_HIT;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return NO_HIT;
      const x = (clientX - rect.left) * meta.width / rect.width;
      const y = (clientY - rect.top) * meta.height / rect.height;
      const column = networkColumnAtX(x, meta);
      if (column < 0) return NO_HIT;
      // The last visible row owns its entire pitch, including the gap below the slat.
      const row = Math.floor((y - meta.originY) / meta.pitchY);
      if (row >= 0 && row <= meta.upBaseRow) return { direction: 'up', column };
      if (row > meta.splitRow && row <= meta.downBaseRow) return { direction: 'down', column };
      return NO_HIT;
    };
    const resolveDrawHover = (meta: NetworkSlatsMeta): NetworkSlatsHover => (hit = resolveHover(meta));
    const draw = (): void => {
      frame = 0;
      const width = host.offsetWidth || 320;
      const model = modelRef.current;
      const density = host.ownerDocument.documentElement.dataset.density;
      // The bootstrap readout can grow its grid row after the first network frame is painted.
      // A resize or the next frame uses the live card size rather than carrying that geometry forward.
      const height = model.keepBootstrapHeight && layout && layout.width === width && layout.density === density && layout.lang === model.lang
        ? layout.height : host.offsetHeight || 320;
      if (!layout || layout.width !== width || layout.height !== height || layout.density !== density || layout.lang !== model.lang) {
        layout = { width, height, density, lang: model.lang };
      }
      const context = resizeNetworkCanvas(canvas, width, height);
      if (!context) return;
      const topClearY = topHeader.offsetTop + topHeader.offsetHeight + 4;
      hit = NO_HIT;
      const meta = drawNetworkSlats(context, {
        width, height, topClearY, frames: model.frames, theme: model.theme,
        windowFrames: liveNetworkWindowForLayout(host.ownerDocument, width),
        nodeId: node.uuid, detail: true, hover: resolveDrawHover,
      });
      if (!meta || hit.direction === null) setHover(null);
      else {
        const { column } = hit;
        const up = hit.direction === 'up';
        const sample = (up ? meta.upSamples : meta.downSamples)[column];
        const time = (up ? meta.upTimes : meta.downTimes)[column];
        const anchor = meta.originX + column * meta.pitchX + meta.slatWidth * 0.5;
        const top = up ? Math.max(46, Math.round(meta.upBarTopY - 4))
          : Math.max(meta.downHeaderY + 20, Math.round(meta.downBarTopY - 4));
        const text = `${time || '—'} · ${up ? '↑' : '↓'} ${sample == null ? '—' : formatRate(sample)}`;
        setHover((current) => current?.text === text && current.top === top && current.anchor === anchor
          && current.width === width ? current : { anchor, width, top, text });
      }
      const nextAxis = meta ? buildAxis(meta, topClearY, downHeader.offsetHeight) : null;
      setAxis((current) => current?.signature === nextAxis?.signature ? current : nextAxis);
    };
    const schedule = (): void => { if (!frame) frame = requestAnimationFrame(draw); };
    scheduleRef.current = schedule;
    const move = (event: MouseEvent): void => {
      clientX = event.clientX;
      clientY = event.clientY;
      schedule();
    };
    const leave = (): void => {
      clientX = null;
      setHover(null);
      schedule();
    };
    const scroll = (): void => { if (clientX !== null) schedule(); };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(host);
    const stopObservingLayout = observeLiveNetworkLayout(host, observer, schedule);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseleave', leave);
    canvas.ownerDocument.addEventListener('scroll', scroll, true);
    schedule();
    return () => {
      stopObservingLayout();
      observer?.disconnect();
      canvas.removeEventListener('mousemove', move);
      canvas.removeEventListener('mouseleave', leave);
      canvas.ownerDocument.removeEventListener('scroll', scroll, true);
      if (frame) cancelAnimationFrame(frame);
      scheduleRef.current = null;
    };
  }, [active, node.uuid]);

  useEffect(() => { if (active) scheduleRef.current?.(); }, [active, frames, node, theme, lang, keepBootstrapHeight]);

  return (
    <div ref={hostRef} id="detail-net-cell" class="glass-panel relative flex min-h-[320px] flex-col overflow-hidden rounded-lg [html[data-density=roomy]_&]:min-h-[344px]">
      <canvas ref={canvasRef} id="detail-net-canvas" class="absolute inset-0 block h-full w-full cursor-crosshair" aria-hidden="true" />
      <div ref={topHeaderRef} id="dnet-top-header" class="pointer-events-none relative z-10 flex flex-col gap-1 px-4 pt-3.5">
        <div class="sg-detail-header flex-wrap">
          <h2 class="sg-detail-title h-8 shrink-0"><Icon name="activity" class="sg-panel-title-icon" /><span>{bilingual(lang, '网络与流量', 'Network & Traffic')}</span></h2>
          <div class="mono-num flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-(--sg-subtle-fg)">
            <span class="whitespace-nowrap">↑ <strong id="dnet-up-total" class="font-medium text-foreground">{formatTrafficGB(node.totalUpGB)}</strong></span>
            <span class="whitespace-nowrap">↓ <strong id="dnet-down-total" class="font-medium text-foreground">{formatTrafficGB(node.totalDownGB)}</strong></span>
          </div>
        </div>
        <div id="dnet-up-header" class="flex items-baseline justify-between gap-2">
          <span class="whitespace-nowrap text-[10.5px] text-muted-foreground">↑ {bilingual(lang, '上行', 'Upload')}</span>
          <span class="mono-num whitespace-nowrap text-[11.5px] font-semibold"><span id="dnet-up-rate">{upParts.value}</span> <span id="dnet-up-unit" class="text-[9.5px] font-normal text-(--sg-subtle-fg)">{upParts.unit}</span></span>
        </div>
      </div>
      <div id="dnet-up-ymax-row" data-axis="upload-value" class="pointer-events-none absolute inset-x-0 z-10 px-3.5 text-right mono-num text-[9px] leading-tight text-(--sg-tick-fg)" style={{ top: axis?.upMaxTop, textShadow: 'var(--sg-tick-shadow)' }}><span id="dnet-up-ymax">{axis?.upMax}</span></div>
      <div id="dnet-up-ymid-row" data-axis="upload-value" class="pointer-events-none absolute inset-x-0 z-10 px-3.5 text-right mono-num text-[9px] leading-tight text-(--sg-tick-fg)" style={{ top: axis?.upMidTop, textShadow: 'var(--sg-tick-shadow)' }}><span id="dnet-up-ymid">{axis?.upMid}</span></div>
      <div id="dnet-up-x-row" data-axis="upload-time" class="pointer-events-none absolute inset-x-0 z-10 flex items-center justify-between pl-3.5 mono-num text-[9px] leading-none text-(--sg-subtle-fg)" style={{ top: axis?.upTimeTop, insetInlineEnd: axis?.rightInset, textShadow: 'var(--sg-tick-shadow)' }}><span id="dnet-up-xstart">{axis?.start}</span><span id="dnet-up-xend">{axis?.end}</span></div>
      <div ref={downHeaderRef} id="dnet-down-header" class="pointer-events-none absolute inset-x-0 z-10 flex items-baseline justify-between gap-2 px-4" style={{ top: axis?.downHeaderTop }}>
        <span class="text-[10.5px] text-muted-foreground">↓ {bilingual(lang, '下行', 'Download')}</span>
        <span class="mono-num text-[11.5px] font-semibold"><span id="dnet-down-rate">{downParts.value}</span> <span id="dnet-down-unit" class="text-[9.5px] font-normal text-(--sg-subtle-fg)">{downParts.unit}</span></span>
      </div>
      <div id="dnet-down-ymax-row" data-axis="download-value" class="pointer-events-none absolute inset-x-0 z-10 px-3.5 text-right mono-num text-[9px] leading-tight text-(--sg-tick-fg)" style={{ top: axis?.downMaxTop, textShadow: 'var(--sg-tick-shadow)' }}><span id="dnet-down-ymax">{axis?.downMax}</span></div>
      <div id="dnet-down-ymid-row" data-axis="download-value" class="pointer-events-none absolute inset-x-0 z-10 px-3.5 text-right mono-num text-[9px] leading-tight text-(--sg-tick-fg)" style={{ top: axis?.downMidTop, textShadow: 'var(--sg-tick-shadow)' }}><span id="dnet-down-ymid">{axis?.downMid}</span></div>
      <div id="dnet-down-x-row" data-axis="download-time" class="pointer-events-none absolute inset-x-0 z-10 flex items-center justify-between pl-3.5 mono-num text-[9px] leading-none text-(--sg-subtle-fg)" style={{ top: axis?.downTimeTop, insetInlineEnd: axis?.rightInset, textShadow: 'var(--sg-tick-shadow)' }}><span id="dnet-down-xstart">{axis?.start}</span><span id="dnet-down-xend">{axis?.end}</span></div>
      <div ref={tipRef} id="dnet-tip" class={`bg-popover pointer-events-none absolute z-20 rounded-sm px-1.5 py-0.5 mono-num text-[9.5px] whitespace-nowrap ${visibleHover ? '' : 'hidden'}`} style={{ top: visibleHover?.top }}>{visibleHover?.text}</div>
    </div>
  );
}

export default DetailLiveNetCard;
