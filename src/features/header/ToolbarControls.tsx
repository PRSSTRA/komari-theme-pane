import type { JSX } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { bilingual } from '../../core/i18n';
import {
  activePopover,
  dismissPopover,
  lang,
  onlyOnline,
  search,
  sortBy,
  togglePopover,
} from '../../core/store';
import type { SortKey } from '../../core/types';
import { positionMenu } from '../../ui/floating';
import { Icon, type IconName } from '../../ui/icons';
import {
  bindPopoverDismiss,
  MobilePopoverPortal,
  useAnchoredMobilePopover,
  useExitPresence,
  useMobilePopoverMode,
} from './popoverPortal';
import { ViewOptionsMenu } from './ViewOptionsMenu';

const BUTTON = 'rounded-lg cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';

const sortOptions: readonly { value: SortKey; zh: string; en: string; icon: IconName }[] = [
  { value: 'weight', zh: '默认', en: 'Default', icon: 'sort-default' },
  { value: 'cpu', zh: 'CPU 占用', en: 'CPU Usage', icon: 'cpu' },
  { value: 'ram', zh: '内存占用', en: 'RAM Usage', icon: 'memory' },
  { value: 'net', zh: '实时网速', en: 'Network Speed', icon: 'activity' },
  { value: 'traffic', zh: '累计流量', en: 'Total Traffic', icon: 'traffic' },
];

const dismissViewOptions = (trigger?: HTMLElement) => dismissPopover('view-options', trigger);
const dismissSort = (trigger?: HTMLElement) => dismissPopover('sort', trigger);

export function ToolbarControls() {
  const viewRoot = useRef<HTMLDivElement>(null);
  const viewMenu = useRef<HTMLDivElement>(null);
  const sortRoot = useRef<HTMLDivElement>(null);
  const sortMenu = useRef<HTMLDivElement>(null);
  const isZh = lang.value === 'zh-CN';
  const viewOpen = activePopover.value === 'view-options';
  const sortOpen = activePopover.value === 'sort';
  const filterActive = onlyOnline.value;
  const mobile = useMobilePopoverMode();
  const viewPortalMounted = useExitPresence(viewOpen && mobile);
  const sortPortalMounted = useExitPresence(sortOpen && mobile);
  const selectedSort = sortOptions.find((option) => option.value === sortBy.value) ?? sortOptions[0]!;

  useAnchoredMobilePopover({
    open: viewOpen,
    mobile,
    anchorRef: viewRoot,
    anchorSelector: '#btn-view-options',
    menuRef: viewMenu,
    placement: 'bottom-end',
    onDismiss: dismissViewOptions,
  });
  useAnchoredMobilePopover({
    open: sortOpen,
    mobile,
    anchorRef: sortRoot,
    anchorSelector: '#sort-select-trigger',
    menuRef: sortMenu,
    placement: 'bottom-end',
    onDismiss: dismissSort,
  });

  useEffect(() => {
    if (!viewOpen && !sortOpen) return;
    const viewButton = viewRoot.current?.querySelector<HTMLButtonElement>('#btn-view-options') ?? null;
    const sortButton = sortRoot.current?.querySelector<HTMLButtonElement>('#sort-select-trigger') ?? null;
    const controller = new AbortController();
    const reposition = () => {
      if (viewOpen) void positionMenu(viewButton, viewMenu.current, 'bottom-end', { signal: controller.signal });
      if (sortOpen) void positionMenu(sortButton, sortMenu.current, 'bottom-end', { signal: controller.signal });
    };
    if (!mobile) {
      reposition();
      window.addEventListener('resize', reposition, { passive: true });
      window.addEventListener('scroll', reposition, { passive: true });
    }
    if (sortOpen && !mobile) {
      sortMenu.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus({ preventScroll: true });
    }
    const releaseDismiss = bindPopoverDismiss(viewOpen ? 'view-options' : 'sort', viewOpen ? viewButton : sortButton, (target) =>
      Boolean(viewRoot.current?.contains(target) || sortRoot.current?.contains(target)
        || viewMenu.current?.contains(target) || sortMenu.current?.contains(target)));
    return () => {
      controller.abort();
      if (!mobile) {
        window.removeEventListener('resize', reposition);
        window.removeEventListener('scroll', reposition);
      }
      releaseDismiss();
    };
  }, [mobile, sortOpen, viewOpen]);

  const closeSort = () => {
    dismissPopover('sort', sortRoot.current?.querySelector<HTMLButtonElement>('#sort-select-trigger'));
  };
  const chooseSort = (value: SortKey, restoreFocus = true) => {
    sortBy.value = value;
    if (restoreFocus) closeSort();
    else dismissSort();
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
      // The option owns Tab; the mobile portal must not re-enter from the trigger.
      if (mobile) event.stopPropagation();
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

  const viewMenuNode = <ViewOptionsMenu menuRef={viewMenu} open={viewOpen} mobile={mobile} />;

  const sortMenuNode = (
    <div
      id="sort-select-menu"
      ref={sortMenu}
      data-slot="menubar-content"
      data-open={mobile ? undefined : String(sortOpen)}
      role="listbox"
      aria-label={isZh ? '排序' : 'Sort'}
      aria-hidden={sortOpen ? undefined : 'true'}
      inert={sortOpen ? undefined : true}
      class="bg-popover sg-popover-anim absolute right-0 top-10 z-40 min-w-[152px] max-w-[calc(100vw-24px)] space-y-1 rounded-lg p-1 text-xs"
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
            class={`flex w-full items-center justify-between gap-2 rounded-sm px-2 py-2 text-left text-foreground hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) ${selected ? 'glass-chosen' : ''}`}
            onClick={(event) => chooseSort(option.value, !mobile || event.detail === 0)}
          >
            <span class="inline-flex items-center gap-2">
              <span data-sort-icon class={`inline-flex items-center ${selected ? 'text-foreground' : 'text-muted-foreground'}`}><Icon name={option.icon} class="h-3.5 w-3.5" /></span>
              <span>{isZh ? option.zh : option.en}</span>
            </span>
            <Icon name="check" data-sort-check="" class={`h-3.5 w-3.5 shrink-0 transition-opacity duration-150 ${selected ? 'opacity-100' : 'opacity-0'}`} />
          </button>
        );
      })}
    </div>
  );

  return (
    <div class="sg-toolbar-controls flex w-full min-w-0 items-center gap-2 md:w-auto md:shrink-0">
      <div data-slot="input-group" class="rounded-lg border transition-colors flex h-9 min-w-0 flex-1 items-center gap-2 px-3 md:w-52 md:flex-none lg:w-56">
        <Icon name="search" class="h-3.5 w-3.5 shrink-0 text-(--sg-subtle-fg)" />
        <span class="sg-input-scale-slot">
          <input
            id="search-input"
            data-slot="input-group-control"
            type="text"
            value={search.value}
            placeholder={bilingual(lang.value, '搜索节点、地区、CPU、标签…', 'Search nodes, region, CPU, tags…')}
            class="h-full w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
            onInput={(event) => { search.value = event.currentTarget.value; }}
          />
        </span>
      </div>
      <div class="sg-toolbar-actions flex shrink-0 items-center gap-2">
        <div ref={viewRoot} id="view-options-root" class="relative flex shrink-0 items-center">
          <button
            type="button"
            id="btn-view-options"
            data-slot="button"
            data-variant="outline"
            data-filter-active={filterActive ? 'true' : undefined}
            aria-haspopup="dialog"
            aria-controls="view-options-menu"
            aria-expanded={viewOpen ? 'true' : 'false'}
            aria-label={isZh ? '显示项设置' : 'Display options'}
            title={isZh ? '显示项设置' : 'Display options'}
            data-tooltip={isZh ? '显示项设置' : 'Display options'}
            class={`sg-view-options-trigger ${BUTTON} inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap border border-transparent px-3 text-xs font-medium`}
            onClick={() => togglePopover('view-options')}
          >
            <Icon name="list-check" class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span class="sg-control-label sg-vo-trigger-label">{isZh ? '显示项' : 'Display'}</span>
            {filterActive && (
              <span
                data-vo-active-dot=""
                aria-hidden="true"
                class="h-[6px] w-[6px] shrink-0 rounded-[1.5px] bg-(--sg-success)"
              />
            )}
          </button>
          {!mobile && viewMenuNode}
        </div>
        <div ref={sortRoot} id="sort-select-root" class="relative flex shrink-0 items-center">
          <button
            type="button"
            id="sort-select-trigger"
            data-slot="select-trigger"
            aria-haspopup="listbox"
            aria-controls="sort-select-menu"
            aria-expanded={sortOpen ? 'true' : 'false'}
            class="rounded-lg border transition-colors aria-expanded:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) inline-flex h-9 min-w-[100px] shrink-0 items-center justify-between gap-2 whitespace-nowrap px-3 text-xs font-medium text-foreground md:min-w-[112px]"
            onClick={() => togglePopover('sort')}
          >
            <span class="inline-flex min-w-0 items-center gap-2">
              <span id="sort-select-icon" class="inline-flex shrink-0 items-center text-muted-foreground"><Icon name={selectedSort.icon} class="h-3.5 w-3.5" /></span>
              <span id="sort-select-label" class="sg-control-label">{isZh ? selectedSort.zh : selectedSort.en}</span>
            </span>
            <Icon name="chevron-down" class="sg-sort-chevron h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          </button>
          {!mobile && sortMenuNode}
        </div>
      </div>
      {mobile && viewPortalMounted && (
        <MobilePopoverPortal visible={viewOpen} onDismiss={dismissViewOptions}>
          {viewMenuNode}
        </MobilePopoverPortal>
      )}
      {mobile && sortPortalMounted && (
        <MobilePopoverPortal visible={sortOpen} onDismiss={dismissSort}>
          {sortMenuNode}
        </MobilePopoverPortal>
      )}
    </div>
  );
}
