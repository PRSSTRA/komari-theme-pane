import { useState } from 'preact/hooks';
import type { LangCode, NormalizedNode } from '../../core/types';
import { bilingual } from '../../core/i18n';
import { formatCityName } from '../../core/format';
import { formatNodeGroupsLabel } from '../../core/nodes';
import { FlagBadge } from '../../data/flags';
import { Icon } from '../../ui/icons';
import { GlassSwitch } from '../../ui/primitives';

interface PinnedNodesListProps {
  readonly lang: LangCode;
  readonly nodes: readonly NormalizedNode[];
  readonly pinned: readonly string[];
  readonly onChange: (pinned: string[]) => void;
}

export function PinnedNodesList({
  lang,
  nodes,
  pinned,
  onChange,
}: PinnedNodesListProps) {
  const [query, setQuery] = useState('');
  const pinnedSet = new Set(pinned);
  const normalizedQuery = query.trim().toLowerCase();
  const visible = normalizedQuery
    ? nodes.filter((node) => `${node.name} ${node.region} ${node.city} ${formatCityName(node.city, lang)} ${node.group} ${formatNodeGroupsLabel(node, lang)}`.toLowerCase().includes(normalizedQuery))
    : nodes;

  const toggle = (uuid: string): void => {
    onChange(pinnedSet.has(uuid) ? pinned.filter((item) => item !== uuid) : [...pinned, uuid]);
  };

  return (
    <section id="pinned-nodes-field" class="border space-y-2.5 rounded-md p-3.5" aria-labelledby="drawer-pinned-label">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-1.5 text-xs font-semibold tracking-tight text-foreground">
          <Icon name="pin" class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span id="drawer-pinned-label" class="truncate">{bilingual(lang, '置顶服务器', 'Pinned Servers')}</span>
          <span id="drawer-pinned-count" class="mono-num shrink-0 text-[10.5px] font-normal text-(--sg-subtle-fg)">{pinnedSet.size || ''}</span>
        </div>
        <button id="btn-clear-pinned" type="button" data-slot="button" data-variant="ghost" disabled={!pinnedSet.size} class="rounded-lg cursor-pointer transition-colors text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground inline-flex h-6 shrink-0 items-center px-1.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={() => onChange([])}>
          {bilingual(lang, '清空', 'Clear')}
        </button>
      </div>
      <label class="sr-only" for="input-pinned-search">{bilingual(lang, '筛选服务器', 'Filter servers')}</label>
      <div data-slot="input-group" class="rounded-lg border transition-colors flex h-8 min-w-0 items-center gap-2 px-2.5">
        <Icon name="search" class="h-3.5 w-3.5 shrink-0 text-(--sg-subtle-fg)" />
        <span class="sg-input-scale-slot">
          <input data-slot="input-group-control" id="input-pinned-search" type="search" value={query} placeholder={bilingual(lang, '筛选服务器…', 'Filter servers…')} class="h-full w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground" onInput={(event) => setQuery(event.currentTarget.value)} />
        </span>
      </div>
      <div id="pinned-nodes-list" class="sg-scroll-thin max-h-44 space-y-1 overflow-y-auto pr-0.5">
        {visible.map((node) => {
          const checked = pinnedSet.has(node.uuid);
          return <div key={node.uuid} data-pin-row={node.uuid} data-tactile-row class="sg-event-row flex cursor-pointer items-center justify-between gap-2.5 rounded-sm px-2 py-1.5" onClick={() => toggle(node.uuid)}>
            <span class="flex min-w-0 flex-1 items-center gap-2">
              <FlagBadge region={node.region} size="sm" />
              <span class="truncate text-xs text-foreground">{node.name}</span>
            </span>
            <GlassSwitch tactileRow data-pin-sw={node.uuid} checked={checked} aria-label={node.name} />
          </div>;
        })}
      </div>
      <div id="pinned-nodes-empty" hidden={visible.length > 0} class="py-3 text-center text-[11px] text-(--sg-subtle-fg)">{bilingual(lang, '无匹配服务器', 'No matching servers')}</div>
    </section>
  );
}
