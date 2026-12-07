import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { bilingual } from '../../core/i18n';
import {
  activePopover,
  effectiveSettings,
  lang,
  loggedIn,
  onlyOnline,
  search,
  setDisplayPreferences,
  sortBy,
  togglePopover,
} from '../../core/store';
import type { DisplayPreferences, NodeViewMode, SortKey } from '../../core/types';
import { positionMenu } from '../../ui/floating';
import { Icon, type IconName } from '../../ui/icons';
import { GlassSwitch, SegmentedTabs } from '../../ui/primitives';
import { TactileButton } from '../../ui/tactile';
import {
  MobilePopoverPortal,
  useAnchoredMobilePopover,
  useExitPresence,
  useMobilePopoverMode,
} from './popoverPortal';

type BooleanPreference =
  | 'show_summary_bar'
  | 'show_event_feed'
  | 'show_world_map'
  | 'show_map_clock'
  | 'show_solar_terminator'
  | 'show_offline_first'
  | 'show_total_traffic'
  | 'show_tags'
  | 'show_pricing'
  | 'show_traffic_bar'
  | 'show_load_temp';

interface ToggleOption {
  key: BooleanPreference;
  zh: string;
  en: string;
  icon: IconName;
  admin?: boolean;
}

const toggleOptions: readonly ToggleOption[] = [
  { key: 'show_summary_bar', zh: '摘要栏', en: 'Summary Bar', icon: 'activity' },
  { key: 'show_event_feed', zh: '事件流', en: 'Event Feed', icon: 'radio' },
  { key: 'show_world_map', zh: '世界地图', en: 'World Map', icon: 'globe' },
  { key: 'show_map_clock', zh: '地图时钟', en: 'Map Clock', icon: 'wifi' },
  { key: 'show_solar_terminator', zh: '晨昏线', en: 'Solar Terminator', icon: 'sun' },
  { key: 'show_offline_first', zh: '离线节点置顶', en: 'Pin Offline First', icon: 'pin' },
  { key: 'show_total_traffic', zh: '累计流量', en: 'Total Traffic', icon: 'traffic' },
  { key: 'show_tags', zh: '节点标签', en: 'Node Tags', icon: 'tag' },
  { key: 'show_pricing', zh: '费用与到期时间', en: 'Billing & Expiry', icon: 'credit-card', admin: true },
  { key: 'show_traffic_bar', zh: '月流量配额', en: 'Monthly Quota', icon: 'toggle' },
  { key: 'show_load_temp', zh: '负载与温度', en: 'Load & Temperature', icon: 'thermometer' },
];

const sortOptions: readonly { value: SortKey; zh: string; en: string; icon: IconName }[] = [
  { value: 'weight', zh: '默认', en: 'Default', icon: 'sort-default' },
  { value: 'cpu', zh: 'CPU 占用', en: 'CPU Usage', icon: 'cpu' },
  { value: 'ram', zh: '内存占用', en: 'RAM Usage', icon: 'memory' },
  { value: 'net', zh: '实时网速', en: 'Network Speed', icon: 'activity' },
  { value: 'traffic', zh: '累计流量', en: 'Total Traffic', icon: 'traffic' },
];

function setBooleanPreference(key: BooleanPreference, value: boolean) {
  setDisplayPreferences({ [key]: value } as Pick<DisplayPreferences, BooleanPreference>);
}

export function ToolbarControls() {
  const viewRoot = useRef<HTMLDivElement>(null);
  const viewMenu = useRef<HTMLDivElement>(null);
  const sortRoot = useRef<HTMLDivElement>(null);
  const sortMenu = useRef<HTMLDivElement>(null);
  const settings = effectiveSettings.value;
  const isZh = lang.value === 'zh-CN';
  const viewOpen = activePopover.value === 'view-options';
  const sortOpen = activePopover.value === 'sort';
  const mobile = useMobilePopoverMode();
  const viewPortalMounted = useExitPresence(viewOpen && mobile);
  const sortPortalMounted = useExitPresence(sortOpen && mobile);
  const selectedSort = sortOptions.find((option) => option.value === sortBy.value) ?? sortOptions[0]!;

  useAnchoredMobilePopover({
    open: viewPortalMounted,
    mobile,
    anchorRef: viewRoot,
    anchorSelector: '#btn-view-options',
    menuRef: viewMenu,
    placement: 'bottom-end',
  });
  useAnchoredMobilePopover({
    open: sortPortalMounted,
    mobile,
    anchorRef: sortRoot,
    anchorSelector: '#sort-select-trigger',
    menuRef: sortMenu,
    placement: 'bottom-end',
  });

  useEffect(() => {
    if (!viewOpen && !sortOpen) return;
    const viewButton = viewRoot.current?.querySelector<HTMLButtonElement>('#btn-view-options') ?? null;
    const sortButton = sortRoot.current?.querySelector<HTMLButtonElement>('#sort-select-trigger') ?? null;
    if (!mobile && viewOpen) void positionMenu(viewButton, viewMenu.current, 'bottom-end');
    if (!mobile && sortOpen) void positionMenu(sortButton, sortMenu.current, 'bottom-end');
    if (sortOpen && (!mobile || sortPortalMounted)) {
      sortMenu.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
    }
    const closeOutside = (event: PointerEvent) => {
      if (!(event.target instanceof Node)) return;
      if (
        !viewRoot.current?.contains(event.target)
        && !sortRoot.current?.contains(event.target)
        && !viewMenu.current?.contains(event.target)
        && !sortMenu.current?.contains(event.target)
      ) activePopover.value = null;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const focusTarget = viewOpen ? viewButton : sortButton;
      activePopover.value = null;
      focusTarget?.focus({ preventScroll: true });
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [mobile, sortOpen, sortPortalMounted, viewOpen]);

  const selectView = (view: NodeViewMode) => setDisplayPreferences({ view });
  const closeSort = () => {
    activePopover.value = null;
    sortRoot.current?.querySelector<HTMLButtonElement>('#sort-select-trigger')?.focus({ preventScroll: true });
  };
  const chooseSort = (value: SortKey) => {
    sortBy.value = value;
    closeSort();
  };
  const handleSortKeyDown: JSX.KeyboardEventHandler<HTMLDivElement> = (event) => {
    const option = event.target instanceof Element
      ? event.target.closest<HTMLButtonElement>('[data-sort-val]')
      : null;
    if (!option) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      const value = option.dataset.sortVal as SortKey | undefined;
      if (value) chooseSort(value);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeSort();
      return;
    }
    if (event.key === 'Tab') {
      closeSort();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[data-sort-val]'));
    const current = options.indexOf(option);
    if (current < 0 || options.length === 0) return;
    const next = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? options.length - 1
        : (current + (event.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
    event.preventDefault();
    options.forEach((item, index) => { item.tabIndex = index === next ? 0 : -1; });
    options[next]?.focus({ preventScroll: true });
  };

  const viewMenuNode = (
    <div
      id="view-options-menu"
      ref={viewMenu}
      data-slot="menubar-content"
      data-open={viewOpen ? 'true' : 'false'}
      role="dialog"
      aria-label={isZh ? '显示项设置' : 'Display options'}
      aria-hidden={viewOpen ? undefined : 'true'}
      inert={viewOpen ? undefined : true}
      class="bg-popover sg-popover-anim absolute right-0 top-10 z-40 w-72 max-w-[calc(100vw-24px)] rounded-lg p-3 text-xs"
    >
      <div class="mb-2.5 text-[11px] font-semibold tracking-tight">{settings.view === 'card' ? (isZh ? '卡片显示项' : 'Card Display') : (isZh ? '列表显示项' : 'Table Columns')}</div>
      <div class="space-y-1">
        {toggleOptions.filter((option) => !option.admin || loggedIn.value).map((option) => (
          <div class="sg-vo-row flex items-center justify-between gap-2.5 rounded-sm px-2 py-1.5 hover:bg-[var(--hover-faint)]" key={option.key}>
            <span id={`vo-label-${option.key}`} class="flex min-w-0 items-center gap-2">
              <Icon name={option.icon} class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span class="truncate">{isZh ? option.zh : option.en}</span>
            </span>
            <GlassSwitch
              checked={settings[option.key]}
              aria-labelledby={`vo-label-${option.key}`}
              onCheckedChange={(checked) => setBooleanPreference(option.key, checked)}
            />
          </div>
        ))}
        <div class="sg-vo-row flex items-center justify-between gap-2.5 rounded-sm px-2 py-1.5 hover:bg-[var(--hover-faint)]">
          <span id="vo-label-compact" class="flex min-w-0 items-center gap-2">
            <Icon name="layers" class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span>{isZh ? '紧凑密度' : 'Compact Density'}</span>
          </span>
          <GlassSwitch
            checked={settings.card_density === 'compact'}
            aria-labelledby="vo-label-compact"
            onCheckedChange={(checked) => setDisplayPreferences({ card_density: checked ? 'compact' : 'comfortable' })}
          />
        </div>
      </div>
    </div>
  );

  const sortMenuNode = (
    <div
      id="sort-select-menu"
      ref={sortMenu}
      data-slot="menubar-content"
      data-open={sortOpen ? 'true' : 'false'}
      role="listbox"
      aria-label={isZh ? '排序' : 'Sort'}
      aria-hidden={sortOpen ? undefined : 'true'}
      inert={sortOpen ? undefined : true}
      class="bg-popover sg-popover-anim absolute right-0 top-10 z-40 min-w-[152px] max-w-[calc(100vw-24px)] space-y-1 rounded-lg p-1.5 text-xs"
      onKeyDown={handleSortKeyDown}
    >
      {sortOptions.map((option) => {
        const selected = option.value === sortBy.value;
        return (
          <button
            key={option.value}
            type="button"
            role="option"
            data-slot="select-item"
            data-sort-val={option.value}
            aria-selected={selected ? 'true' : 'false'}
            tabIndex={selected ? 0 : -1}
            class={`flex w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-left hover:bg-accent ${selected ? 'glass-chosen' : ''}`}
            onClick={() => chooseSort(option.value)}
          >
            <span class="inline-flex items-center gap-2"><Icon name={option.icon} class="h-3.5 w-3.5" />{isZh ? option.zh : option.en}</span>
            {selected && <Icon name="check" class="h-3.5 w-3.5" />}
          </button>
        );
      })}
    </div>
  );

  return (
    <div class="sg-toolbar-controls flex w-full min-w-0 flex-wrap items-center gap-2 sm:gap-2.5 md:contents">
      <div data-slot="input-group" class="flex h-9 min-w-[180px] flex-1 items-center gap-2 rounded-lg border px-3 md:w-56 md:min-w-0 md:max-w-full md:flex-none">
        <Icon name="search" class="h-3.5 w-3.5 shrink-0 text-(--sg-subtle-fg)" />
        <input
          id="search-input"
          data-slot="input-group-control"
          type="search"
          value={search.value}
          placeholder={bilingual(lang.value, '搜索节点、地区、CPU、标签…', 'Search nodes, region, CPU, tags…')}
          class="w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
          onInput={(event) => { search.value = event.currentTarget.value; }}
        />
        {search.value && (
          <TactileButton
            aria-label={isZh ? '清除搜索' : 'Clear search'}
            data-tooltip={isZh ? '清除搜索' : 'Clear search'}
            class="inline-grid h-6 w-6 shrink-0 place-items-center rounded-sm"
            onClick={() => { search.value = ''; }}
          >
            <Icon name="close" class="h-3 w-3" />
          </TactileButton>
        )}
      </div>
      <div class="sg-toolbar-actions flex max-w-full min-w-0 flex-wrap items-center gap-2 sm:gap-2.5 md:w-max">
        <TactileButton
          id="btn-online-only"
          data-slot="toggle"
          data-variant="outline"
          aria-pressed={onlyOnline.value ? 'true' : 'false'}
          class="group/online-filter inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-input px-3 text-xs font-medium text-muted-foreground aria-pressed:text-foreground"
          onClick={() => { onlyOnline.value = !onlyOnline.value; }}
        >
          {onlyOnline.value ? <Icon name="check-small" class="h-3 w-3 text-(--sg-success)" /> : <span class="h-[6px] w-[6px] rounded-[1.5px] bg-(--sg-success)" />}
          <span class="sg-control-label">{isZh ? '仅看在线' : 'Online only'}</span>
        </TactileButton>
        <div ref={viewRoot} id="view-tabs-root" class="relative flex shrink-0 items-center gap-2">
          <SegmentedTabs<NodeViewMode>
            id="view-tabs"
            role="tablist"
            ariaLabel={isZh ? '视图切换' : 'Switch view'}
            class="inline-flex h-9"
            options={[
              { value: 'card', icon: <Icon name="grid" class="h-3.5 w-3.5" />, label: isZh ? '卡片' : 'Cards' },
              { value: 'table', icon: <Icon name="list" class="h-3.5 w-3.5" />, label: isZh ? '列表' : 'Table' },
            ]}
            selected={settings.view}
            onSelect={selectView}
          />
          <TactileButton
            id="btn-view-options"
            data-slot="button"
            data-variant="outline"
            aria-haspopup="dialog"
            aria-controls="view-options-menu"
            aria-expanded={viewOpen ? 'true' : 'false'}
            aria-label={isZh ? '显示项设置' : 'Display options'}
            data-tooltip={isZh ? '显示项设置' : 'Display options'}
            class="sg-view-options-trigger inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent"
            onClick={() => togglePopover('view-options')}
          >
            <Icon name="list-check" class="h-3.5 w-3.5" />
          </TactileButton>
          {!mobile && viewMenuNode}
        </div>
        <div ref={sortRoot} id="sort-select-root" class="relative flex shrink-0 items-center">
          <TactileButton
            id="sort-select-trigger"
            data-slot="select-trigger"
            aria-haspopup="listbox"
            aria-controls="sort-select-menu"
            aria-expanded={sortOpen ? 'true' : 'false'}
            class="inline-flex h-9 min-w-[104px] shrink-0 items-center justify-between gap-2 rounded-lg border px-3 text-xs font-medium md:min-w-[116px]"
            onClick={() => togglePopover('sort')}
          >
            <span class="inline-flex min-w-0 items-center gap-1.5">
              <Icon name={selectedSort.icon} class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span class="sg-control-label">{isZh ? selectedSort.zh : selectedSort.en}</span>
            </span>
            <Icon name="chevron-down" class="sg-sort-chevron h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </TactileButton>
          {!mobile && sortMenuNode}
        </div>
      </div>
      {mobile && viewPortalMounted && (
        <MobilePopoverPortal visible={viewOpen} onDismiss={() => { activePopover.value = null; }}>
          {viewMenuNode}
        </MobilePopoverPortal>
      )}
      {mobile && sortPortalMounted && (
        <MobilePopoverPortal visible={sortOpen} onDismiss={closeSort}>
          {sortMenuNode}
        </MobilePopoverPortal>
      )}
    </div>
  );
}
