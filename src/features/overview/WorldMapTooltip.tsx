import type { LangCode, NormalizedNode } from '../../core/types';
import { formatCityName, formatRate, nodeStatusColor } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import { sortNodesBySeverity } from '../../canvas/world-map-renderer';
import { FlagBadge } from '../../data/flags';
import { useLayoutEffect, useRef } from 'preact/hooks';

interface ScrollSnapshot {
  readonly uuid: string | null;
  readonly offset: number;
  readonly scrollTop: number;
}

function visibleRowSnapshot(scroller: HTMLElement, list: HTMLDivElement): ScrollSnapshot {
  const { top, bottom } = scroller.getBoundingClientRect();
  const rows = [...list.querySelectorAll<HTMLButtonElement>('[data-pick-node]')];
  const visible = (row: HTMLButtonElement): boolean => {
    const rect = row.getBoundingClientRect();
    return rect.bottom > top && rect.top < bottom;
  };
  const focused = document.activeElement instanceof HTMLButtonElement
    && list.contains(document.activeElement) && visible(document.activeElement)
    ? document.activeElement : null;
  const anchor = focused ?? rows.find(visible) ?? null;
  return {
    uuid: anchor?.dataset.pickNode ?? null,
    offset: anchor ? anchor.getBoundingClientRect().top - top : 0,
    scrollTop: scroller.scrollTop,
  };
}

function restoreVisibleRow(scroller: HTMLElement, list: HTMLDivElement, snapshot: ScrollSnapshot): void {
  const anchor = snapshot.uuid
    ? list.querySelector<HTMLButtonElement>(`[data-pick-node="${CSS.escape(snapshot.uuid)}"]`)
    : null;
  if (!anchor) {
    scroller.scrollTop = snapshot.scrollTop;
    return;
  }
  scroller.scrollTop += anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top
    - snapshot.offset;
}

interface WorldMapTooltipProps {
  readonly nodes: readonly NormalizedNode[];
  readonly lang: LangCode;
  readonly interactive: boolean;
  readonly touchMode: boolean;
  readonly onSelect: (uuid: string) => void;
}

export function WorldMapTooltip({ nodes, lang, interactive, touchMode, onSelect }: WorldMapTooltipProps) {
  const sorted = sortNodesBySeverity(nodes);
  const orderKey = sorted.map((node) => node.uuid).join('\u0000');
  const listRef = useRef<HTMLDivElement>(null);
  const previousOrderRef = useRef(orderKey);
  const pendingScrollRef = useRef<readonly [ScrollSnapshot, ScrollSnapshot] | null>(null);
  if (previousOrderRef.current !== orderKey) {
    const list = listRef.current;
    if (list?.parentElement) {
      pendingScrollRef.current = [visibleRowSnapshot(list, list), visibleRowSnapshot(list.parentElement, list)];
    }
    previousOrderRef.current = orderKey;
  }
  useLayoutEffect(() => {
    const list = listRef.current;
    const snapshot = pendingScrollRef.current;
    if (list?.parentElement && snapshot) {
      restoreVisibleRow(list, list, snapshot[0]);
      restoreVisibleRow(list.parentElement, list, snapshot[1]);
    }
    pendingScrollRef.current = null;
  }, [orderKey]);

  const multi = sorted.length > 1;
  const regions = new Set(sorted.map((node) => node.region.trim().toUpperCase()).filter(Boolean));
  const sameRegion = regions.size === 1;
  const city = sameRegion ? formatCityName(sorted[0]!.city || sorted[0]!.region, lang)
    : bilingual(lang, `${sorted.length} 个邻近节点`, `${sorted.length} nearby nodes`);

  return <>
    {multi && <div class="mb-1.5 flex items-center justify-between gap-2 pb-0.5">
      <div class="flex items-center gap-1.5 font-medium">
        {sameRegion ? <FlagBadge region={sorted[0]!.region} size="sm"/> : <svg
          data-map-cluster-globe class="h-3.5 w-3.5 shrink-0"
          style={{ color: 'var(--muted-foreground)' }} viewBox="0 0 24 24" fill="none"
          stroke="currentColor" stroke-width="1.85" stroke-linecap="round"
          stroke-linejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10"/><path d="M2 12h20"/>
          <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>
        </svg>}
        <span>{city}</span>
      </div>
      <span class="mono-num text-[10px]" style={{ color: 'var(--muted-foreground)' }}>
        {sorted.filter((node) => node.online).length}/{sorted.length} {t(lang, 'online')}
      </span>
    </div>}
    <div ref={listRef} data-map-tip-list class={multi ? 'max-h-36 space-y-1 overflow-y-auto' : ''}>
      {sorted.map((node) => {
        const content = multi ? <>
          <span class="flex min-w-0 items-center gap-1.5">
            <span data-map-status class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]"
              style={{ background: nodeStatusColor(node) }}/>
            {!sameRegion && <FlagBadge region={node.region} size="sm"/>}
            <span class="truncate font-medium">{node.name}</span>
          </span>
          <span class="mono-num shrink-0 text-[10px]" style={{ color: 'var(--muted-foreground)' }}>
            {node.online ? `${node.cpu.toFixed(0)}%` : t(lang, 'offline')}
          </span>
        </> : <>
          <span class="flex items-center justify-between gap-2">
            <span class="flex min-w-0 items-center gap-1.5">
              <FlagBadge region={node.region} size="sm"/>
              <span class="truncate font-medium">{node.name}</span>
            </span>
            <span data-map-status class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]"
              style={{ background: nodeStatusColor(node) }}/>
          </span>
          <span class="mt-1.5 flex items-center justify-between mono-num text-[10.5px]"
            style={{ color: 'var(--muted-foreground)' }}>
            <span>CPU {node.online ? `${node.cpu.toFixed(1)}%` : '—'}</span>
            <span>↑ {node.online ? formatRate(node.netOut) : '0 B/s'}</span>
          </span>
        </>;
        return interactive
          ? <button key={node.uuid} type="button" data-pick-node={node.uuid}
              class={`${multi ? `flex items-center justify-between gap-2 rounded-sm ${touchMode ? 'px-2 py-2' : 'px-1.5 py-1'}` : 'block'} w-full cursor-pointer text-left transition-colors hover:bg-white/10`}
              onClick={(event) => { event.stopPropagation(); onSelect(node.uuid); }}>{content}</button>
          : <div key={node.uuid}>{content}</div>;
      })}
    </div>
  </>;
}
