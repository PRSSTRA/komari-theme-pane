import { useEffect, useRef, useState } from 'preact/hooks';
import { drawNetworkSlats, hitNetworkSlats, resizeNetworkCanvas, type NetworkSlatsMeta } from '../../canvas/network-slats';
import { formatRate, formatRateParts, formatTrafficGB } from '../../core/format';
import { bilingual } from '../../core/i18n';
import type { LangCode, LiveNetworkFrame, NormalizedNode, ResolvedTheme } from '../../core/types';
import { Icon } from '../../ui/icons';

export interface DetailLiveNetCardProps {
  readonly node: NormalizedNode;
  readonly frames: readonly LiveNetworkFrame[];
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
}

interface HoverReadout { readonly left: number; readonly top: number; readonly text: string }

export function DetailLiveNetCard({ node, frames, theme, lang }: DetailLiveNetCardProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const metaRef = useRef<NetworkSlatsMeta | null>(null);
  const [hover, setHover] = useState<HoverReadout | null>(null);
  const latest = frames.at(-1)?.byNode.get(node.uuid);
  const upParts = formatRateParts(latest?.up ?? node.netOut);
  const downParts = formatRateParts(latest?.down ?? node.netIn);

  useEffect(() => {
    const host = hostRef.current;
    const canvas = canvasRef.current;
    if (!host || !canvas) return;
    let frame = 0;
    let hovered: { direction: 'up' | 'down' | null; column: number } = { direction: null, column: -1 };
    const draw = (): void => {
      frame = 0;
      const width = Math.max(240, host.getBoundingClientRect().width || host.clientWidth || 320);
      const height = Math.max(300, host.getBoundingClientRect().height || host.clientHeight || 320);
      const context = resizeNetworkCanvas(canvas, width, height);
      if (!context) return;
      metaRef.current = drawNetworkSlats(context, {
        width, height, topClearY: 62, frames, theme, nodeId: node.uuid, detail: true, hover: hovered,
      });
    };
    const schedule = (): void => { if (!frame) frame = requestAnimationFrame(draw); };
    const move = (event: MouseEvent): void => {
      const meta = metaRef.current;
      const rect = canvas.getBoundingClientRect();
      if (!meta || rect.width < 1 || rect.height < 1) return;
      const x = (event.clientX - rect.left) * meta.width / rect.width;
      const y = (event.clientY - rect.top) * meta.height / rect.height;
      const next = hitNetworkSlats(x, y, meta);
      hovered = next;
      if (next.direction === null || next.column < 0) setHover(null);
      else {
        const sample = next.direction === 'up' ? meta.upSamples[next.column] : meta.downSamples[next.column];
        const time = next.direction === 'up' ? meta.upTimes[next.column] : meta.downTimes[next.column];
        const label = next.direction === 'up' ? bilingual(lang, '上行', 'Upload') : bilingual(lang, '下行', 'Download');
        setHover({
          left: Math.max(8, Math.min(meta.width - 150, x + 8)),
          top: Math.max(54, y - 24),
          text: `${time || '—'} · ${label} ${sample == null ? '—' : formatRate(sample)}`,
        });
      }
      schedule();
    };
    const leave = (): void => {
      hovered = { direction: null, column: -1 };
      setHover(null);
      schedule();
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(host);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseleave', leave);
    schedule();
    return () => {
      observer?.disconnect();
      canvas.removeEventListener('mousemove', move);
      canvas.removeEventListener('mouseleave', leave);
      if (frame) cancelAnimationFrame(frame);
      metaRef.current = null;
    };
  }, [frames, lang, node.uuid, theme]);

  return (
    <section ref={hostRef} id="detail-net-cell" class="glass-panel relative mt-3.5 flex min-h-[320px] flex-col overflow-hidden rounded-lg" aria-labelledby="detail-network-title">
      <canvas ref={canvasRef} id="detail-net-canvas" class="absolute inset-0 block h-full w-full cursor-crosshair" aria-hidden="true" />
      <div class="pointer-events-none relative z-10 flex flex-col gap-1 px-4 pt-3.5">
        <div class="sg-detail-header flex-wrap">
          <h2 id="detail-network-title" class="sg-detail-title h-8 shrink-0"><Icon name="activity" class="sg-panel-title-icon" /><span>{bilingual(lang, '网络与流量', 'Network & Traffic')}</span></h2>
          <div class="mono-num flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] text-(--sg-subtle-fg)">
            <span>↑ <strong class="font-medium text-foreground">{formatTrafficGB(node.totalUpGB)}</strong></span>
            <span>↓ <strong class="font-medium text-foreground">{formatTrafficGB(node.totalDownGB)}</strong></span>
          </div>
        </div>
        <div class="flex items-baseline justify-between gap-2"><span class="text-[10.5px] text-muted-foreground">↑ {bilingual(lang, '上行', 'Upload')}</span><span class="mono-num text-[11.5px] font-semibold">{upParts.value} <span class="text-[9.5px] font-normal text-(--sg-subtle-fg)">{upParts.unit}</span></span></div>
      </div>
      <div class="pointer-events-none absolute inset-x-0 top-[54%] z-10 flex items-baseline justify-between gap-2 px-4"><span class="text-[10.5px] text-muted-foreground">↓ {bilingual(lang, '下行', 'Download')}</span><span class="mono-num text-[11.5px] font-semibold">{downParts.value} <span class="text-[9.5px] font-normal text-(--sg-subtle-fg)">{downParts.unit}</span></span></div>
      {hover && <div id="dnet-tip" class="bg-popover pointer-events-none absolute z-20 rounded-sm px-1.5 py-0.5 mono-num text-[9.5px] whitespace-nowrap" style={{ left: hover.left, top: hover.top }}>{hover.text}</div>}
    </section>
  );
}

export default DetailLiveNetCard;
