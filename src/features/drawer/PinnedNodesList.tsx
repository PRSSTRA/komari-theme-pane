import { useMemo, useState } from 'preact/hooks';
import type { LangCode, NormalizedNode } from '../../core/types';
import { bilingual } from '../../core/i18n';
import { Icon } from '../../ui/icons';
import { GlassSwitch } from '../../ui/primitives';
import { TactileButton } from '../../ui/tactile';

export interface PinnedNodesListProps {
  readonly loggedIn: boolean;
  readonly lang?: LangCode;
  readonly nodes: readonly NormalizedNode[];
  readonly pinned: readonly string[];
  readonly onChange: (pinned: string[]) => void;
}

export function PinnedNodesList({
  loggedIn,
  lang = 'zh-CN',
  nodes,
  pinned,
  onChange,
}: PinnedNodesListProps) {
  const [query, setQuery] = useState('');
  const pinnedSet = useMemo(() => new Set(pinned), [pinned]);
  const orderedNodes = useMemo(() => {
    const byId = new Map(nodes.map((node) => [node.uuid, node]));
    const ordered: NormalizedNode[] = [];
    for (const uuid of pinned) {
      const node = byId.get(uuid);
      if (node) ordered.push(node);
      byId.delete(uuid);
    }
    for (const node of nodes) if (byId.has(node.uuid)) ordered.push(node);
    return ordered;
  }, [nodes, pinned]);
  const normalizedQuery = query.trim().toLowerCase();
  const visible = normalizedQuery
    ? orderedNodes.filter((node) => `${node.name} ${node.region} ${node.city} ${node.group} ${node.tags.join(' ')}`.toLowerCase().includes(normalizedQuery))
    : orderedNodes;

  if (!loggedIn) return null;

  const toggle = (uuid: string): void => {
    onChange(pinnedSet.has(uuid) ? pinned.filter((item) => item !== uuid) : [...pinned, uuid]);
  };
  const move = (uuid: string, offset: -1 | 1): void => {
    const from = pinned.indexOf(uuid);
    const to = from + offset;
    if (from < 0 || to < 0 || to >= pinned.length) return;
    const next = [...pinned];
    [next[from], next[to]] = [next[to] as string, next[from] as string];
    onChange(next);
  };

  return (
    <section id="pinned-nodes-field" class="border space-y-2.5 rounded-md p-3.5" aria-labelledby="drawer-pinned-label">
      <div class="flex items-center justify-between gap-2">
        <h2 id="drawer-pinned-label" class="flex min-w-0 items-center gap-1.5 text-xs font-semibold tracking-tight">
          <Icon name="pin" class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <span class="truncate">{bilingual(lang, '置顶服务器', 'Pinned servers')}</span>
          <span id="drawer-pinned-count" class="mono-num shrink-0 text-[10.5px] font-normal text-(--sg-subtle-fg)">{pinned.length || ''}</span>
        </h2>
        <TactileButton type="button" disabled={pinned.length === 0} class="rounded-lg text-muted-foreground enabled:hover:bg-accent enabled:hover:text-foreground inline-flex h-6 shrink-0 items-center px-1.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={() => onChange([])}>
          {bilingual(lang, '清空', 'Clear')}
        </TactileButton>
      </div>
      <label class="sr-only" for="input-pinned-search">{bilingual(lang, '筛选服务器', 'Filter servers')}</label>
      <div data-slot="input-group" class="rounded-lg border transition-colors flex h-8 items-center gap-2 px-2.5">
        <Icon name="search" class="h-3.5 w-3.5 shrink-0 text-(--sg-subtle-fg)" />
        <input data-slot="input-group-control" id="input-pinned-search" type="search" value={query} placeholder={bilingual(lang, '筛选服务器…', 'Filter servers…')} class="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground" onInput={(event) => setQuery(event.currentTarget.value)} />
      </div>
      <div id="pinned-nodes-list" class="sg-scroll-thin max-h-44 space-y-1 overflow-y-auto pr-0.5">
        {visible.map((node) => {
          const checked = pinnedSet.has(node.uuid);
          const position = pinned.indexOf(node.uuid);
          return <div key={node.uuid} data-pin-row={node.uuid} data-tactile-row class="sg-event-row flex items-center justify-between gap-2.5 rounded-sm px-2 py-1.5">
            <span class="flex min-w-0 flex-1 items-center gap-2">
              <span aria-hidden="true" class="text-sm">{node.flag || '🌐'}</span>
              <span class="truncate text-xs text-foreground">{node.name}</span>
            </span>
            {checked && <span class="flex shrink-0 items-center">
              <TactileButton type="button" disabled={position === 0} aria-label={bilingual(lang, `上移 ${node.name}`, `Move ${node.name} up`)} title={bilingual(lang, '上移', 'Move up')} data-tooltip={bilingual(lang, '上移', 'Move up')} class="rounded-sm inline-flex h-6 w-6 items-center justify-center text-muted-foreground disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={() => move(node.uuid, -1)}>
                <Icon name="chevron-down" class="h-3 w-3 rotate-180" />
              </TactileButton>
              <TactileButton type="button" disabled={position === pinned.length - 1} aria-label={bilingual(lang, `下移 ${node.name}`, `Move ${node.name} down`)} title={bilingual(lang, '下移', 'Move down')} data-tooltip={bilingual(lang, '下移', 'Move down')} class="rounded-sm inline-flex h-6 w-6 items-center justify-center text-muted-foreground disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={() => move(node.uuid, 1)}>
                <Icon name="chevron-down" class="h-3 w-3" />
              </TactileButton>
            </span>}
            <GlassSwitch checked={checked} aria-label={node.name} onCheckedChange={() => toggle(node.uuid)} />
          </div>;
        })}
      </div>
      {visible.length === 0 && <p id="pinned-nodes-empty" class="py-3 text-center text-[11px] text-(--sg-subtle-fg)">{bilingual(lang, '无匹配服务器', 'No matching servers')}</p>}
    </section>
  );
}

export default PinnedNodesList;
