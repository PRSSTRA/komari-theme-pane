import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { CONTINENT_ORDER } from '../../data/country-continents';
import {
  formatGroupLabel,
  getNodeGroupKeys,
  UNGROUPED_KEY,
} from '../../core/nodes';
import type { LangCode, NormalizedNode } from '../../core/types';

export interface GroupTabsProps {
  nodes: readonly NormalizedNode[];
  selected: string;
  lang: LangCode;
  onSelect: (group: string) => void;
}

interface GroupEntry {
  key: string;
  count: number;
}

const TAB_CLASS =
  'inline-flex h-full shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-transparent px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';

function buildGroups(nodes: readonly NormalizedNode[]): GroupEntry[] {
  const counts = new Map<string, number>([['ALL', nodes.length]]);
  for (const node of nodes) {
    for (const key of getNodeGroupKeys(node)) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const order = CONTINENT_ORDER as readonly string[];
  const groups = [...counts.entries()]
    .filter(([key, count]) => key !== 'ALL' && count > 0)
    .sort(([left], [right]) => {
      if (left === UNGROUPED_KEY) return right === UNGROUPED_KEY ? 0 : 1;
      if (right === UNGROUPED_KEY) return -1;
      const leftIndex = order.indexOf(left);
      const rightIndex = order.indexOf(right);
      if (leftIndex >= 0 && rightIndex >= 0) return leftIndex - rightIndex;
      if (leftIndex >= 0) return -1;
      if (rightIndex >= 0) return 1;
      return left.localeCompare(right);
    })
    .map(([key, count]) => ({ key, count }));
  return [{ key: 'ALL', count: nodes.length }, ...groups];
}

function revealTab(container: HTMLDivElement, tab: HTMLButtonElement): void {
  if (container.scrollWidth <= container.clientWidth) return;
  const tabRect = tab.getBoundingClientRect();
  const containerRect = container.getBoundingClientRect();
  const start = containerRect.left + container.clientLeft;
  const end = start + container.clientWidth;
  if ((tabRect.left >= start && tabRect.right <= end)
    || (tabRect.left <= start && tabRect.right >= end)) return;
  const fromStart = tabRect.left - start;
  const fromEnd = tabRect.right - end;
  const left = Math.abs(fromStart) < Math.abs(fromEnd) ? fromStart : fromEnd;
  const smooth = window.matchMedia?.('(prefers-reduced-motion: no-preference)').matches ?? false;
  container.scrollBy({ left, behavior: smooth ? 'smooth' : 'auto' });
}

export function GroupTabs({ nodes, selected, lang, onSelect }: GroupTabsProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef(new Map<string, HTMLButtonElement>());
  const groups = useMemo(() => buildGroups(nodes), [nodes]);
  const groupKeys = groups.map(({ key }) => key).join('\u0000');
  const [focused, setFocused] = useState(selected);
  const firstCustomIndex = groups.findIndex(
    ({ key }, index) => index > 0 && !(CONTINENT_ORDER as readonly string[]).includes(key),
  );
  const hasContinents = groups.some(({ key }) =>
    (CONTINENT_ORDER as readonly string[]).includes(key));

  useEffect(() => {
    if (!groups.some(({ key }) => key === selected)) onSelect('ALL');
  }, [groupKeys, groups, onSelect, selected]);

  useEffect(() => {
    setFocused(groups.some(({ key }) => key === selected) ? selected : 'ALL');
  }, [groupKeys, groups, selected]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const syncFade = () => {
      const maxScroll = container.scrollWidth - container.clientWidth;
      if (maxScroll <= 2) {
        container.removeAttribute('data-fade-left');
        container.removeAttribute('data-fade-right');
        return;
      }
      container.dataset.fadeLeft = String(container.scrollLeft > 4);
      container.dataset.fadeRight = String(container.scrollLeft < maxScroll - 4);
    };
    container.addEventListener('scroll', syncFade, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(syncFade);
    observer?.observe(container);
    const frame = requestAnimationFrame(syncFade);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      container.removeEventListener('scroll', syncFade);
    };
  }, [groupKeys]);

  useEffect(() => {
    const container = containerRef.current;
    const button = buttonRefs.current.get(selected);
    if (!container || !button) return;
    const frame = requestAnimationFrame(() => revealTab(container, button));
    return () => cancelAnimationFrame(frame);
  }, [selected, groupKeys]);

  const focusTab = (index: number): void => {
    const groupEntry = groups[index];
    const container = containerRef.current;
    if (!groupEntry || !container) return;
    const button = buttonRefs.current.get(groupEntry.key);
    if (!button) return;
    setFocused(groupEntry.key);
    button.focus({ preventScroll: true });
    revealTab(container, button);
  };

  return (
    <div
      id="group-tabs"
      ref={containerRef}
      data-slot="tabs-list"
      data-variant="default"
      role="tablist"
      aria-label={lang === 'en' ? 'Node groups' : '节点分组'}
      class="sg-scroll-none inline-flex h-9 max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-lg bg-muted p-[3px]"
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (!(next instanceof Node) || !event.currentTarget.contains(next)) setFocused(selected);
      }}
    >
      {groups.map(({ key, count }, index) => {
        const active = selected === key;
        return (
          <>
            {hasContinents && index === firstCustomIndex && (
              <span
                role="separator"
                aria-orientation="vertical"
                aria-hidden="true"
                class="sg-group-divider"
              />
            )}
            <button
              key={key}
              ref={(element) => {
                if (element) buttonRefs.current.set(key, element);
                else buttonRefs.current.delete(key);
              }}
              type="button"
              role="tab"
              data-slot="tabs-trigger"
              data-group={key}
              data-active={String(active)}
              aria-selected={active}
              tabIndex={focused === key ? 0 : -1}
              class={TAB_CLASS}
              onKeyDown={(event) => {
                let nextIndex: number | null = null;
                if (event.key === 'ArrowLeft') {
                  nextIndex = (index - 1 + groups.length) % groups.length;
                } else if (event.key === 'ArrowRight') {
                  nextIndex = (index + 1) % groups.length;
                } else if (event.key === 'Home') {
                  nextIndex = 0;
                } else if (event.key === 'End') {
                  nextIndex = groups.length - 1;
                } else if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onSelect(key);
                  return;
                }
                if (nextIndex === null) return;
                event.preventDefault();
                focusTab(nextIndex);
              }}
              onClick={(event) => {
                setFocused(key);
                onSelect(key);
                const container = containerRef.current;
                if (container) revealTab(container, event.currentTarget);
              }}
            >
              <span>{formatGroupLabel(key, lang)}</span>
              <span class="mono-num shrink-0 text-[11px] opacity-65">{count}</span>
            </button>
          </>
        );
      })}
    </div>
  );
}
