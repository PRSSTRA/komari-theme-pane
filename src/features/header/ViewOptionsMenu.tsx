import type { RefObject } from 'preact';
import {
  effectiveSettings,
  lang,
  loggedIn,
  nodes,
  onlyOnline,
  setDisplayPreferences,
} from '../../core/store';
import type { NodeViewMode } from '../../core/types';
import { Icon, type IconName } from '../../ui/icons';
import { GlassSwitch } from '../../ui/primitives';

type BooleanPreference =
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
  tableZh?: string;
  tableEn?: string;
}

const fieldOptions: readonly ToggleOption[] = [
  { key: 'show_total_traffic', zh: '节点累计流量', en: 'Cumulative Traffic', tableZh: '累计流量列', icon: 'traffic' },
  { key: 'show_pricing', zh: '费用与到期时间', en: 'Billing & Expiry', tableEn: 'Billing Info', icon: 'credit-card', admin: true },
  { key: 'show_traffic_bar', zh: '月流量配额进度条', en: 'Monthly Quota Bar', tableEn: 'Monthly Quota', icon: 'toggle' },
  { key: 'show_tags', zh: '节点标签', en: 'Node Tags', icon: 'tag' },
  { key: 'show_load_temp', zh: 'Load 负载与温度', en: 'Load & Temp', icon: 'thermometer' },
];

function setBooleanPreference(key: BooleanPreference, value: boolean) {
  setDisplayPreferences({ [key]: value });
}

export interface ViewOptionsMenuProps {
  menuRef: RefObject<HTMLDivElement>;
  open: boolean;
  mobile: boolean;
}

export function ViewOptionsMenu({ menuRef, open, mobile }: ViewOptionsMenuProps) {
  const settings = effectiveSettings.value;
  const isZh = lang.value === 'zh-CN';
  const isCard = settings.view === 'card';
  const hasTags = nodes.value.some((node) => node.tags.length > 0);
  const onlineOnly = onlyOnline.value;
  const offlineFirst = settings.show_offline_first;
  const selectView = (view: NodeViewMode) => setDisplayPreferences({ view });

  return (
    <div
      id="view-options-menu"
      ref={menuRef}
      data-slot="menubar-content"
      data-open={mobile ? undefined : String(open)}
      role="dialog"
      aria-label={isZh ? '显示项设置' : 'Display options'}
      aria-hidden={open ? undefined : 'true'}
      inert={open ? undefined : true}
      class="bg-popover sg-popover-anim sg-vo-popover absolute right-0 top-10 z-40 w-[276px] max-w-[calc(100vw-24px)] rounded-lg text-xs"
    >
      <div class="sg-vo-head">
        <span class="text-[12.5px] font-semibold tracking-tight text-foreground">
          {isZh ? '显示项' : 'Display'}
        </span>
      </div>

      <div class="sg-vo-section">
        <div class="sg-vo-section-label">{isZh ? '视图模式' : 'View Mode'}</div>
        <div
          id="view-tabs"
          role="tablist"
          aria-label={isZh ? '视图切换' : 'Switch view'}
          class="sg-vo-view-seg"
        >
          {([
            ['card', 'grid', 'cardView', isZh ? '卡片' : 'Cards'],
            ['table', 'list', 'tableView', isZh ? '列表' : 'Table'],
          ] as const).map(([view, icon, labelKey, label]) => {
            const selected = settings.view === view;
            return (
              <button
                key={view}
                id={`btn-view-${view}`}
                type="button"
                role="tab"
                data-slot="tabs-trigger"
                aria-label={label}
                aria-selected={selected}
                data-active={String(selected)}
                class="sg-vo-view-btn"
                onClick={() => selectView(view)}
              >
                <Icon name={icon} class="h-3.5 w-3.5 shrink-0" />
                <span data-i18n={labelKey}>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div class="sg-vo-section">
        <div class="sg-vo-section-label">{isZh ? '筛选与置顶' : 'Filter & Order'}</div>
        <div class="space-y-0.5">
          <div class="sg-vo-row flex items-center justify-between gap-2.5 rounded-sm px-2 py-1.5 transition-colors hover:bg-[var(--hover-faint)]">
            <div class="flex min-w-0 items-center gap-2">
              <span data-vo-icon="only_online" class="inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                <span aria-hidden="true" class="h-[6px] w-[6px] shrink-0 rounded-[1.5px] bg-(--sg-success)" />
              </span>
              <div id="vo-label-only_online" class="truncate text-xs text-foreground" data-i18n="onlyOnline">
                {isZh ? '仅看在线' : 'Online only'}
              </div>
            </div>
            <GlassSwitch
              checked={onlineOnly}
              data-vo-sw="only_online"
              aria-labelledby="vo-label-only_online"
              onCheckedChange={(next) => { onlyOnline.value = next; }}
            />
          </div>
          <div class="sg-vo-row flex items-center justify-between gap-2.5 rounded-sm px-2 py-1.5 transition-colors hover:bg-[var(--hover-faint)]">
            <div class="flex min-w-0 items-center gap-2">
              <span data-vo-icon="show_offline_first" class={`inline-flex shrink-0 items-center transition-colors duration-150 ${offlineFirst ? 'text-foreground' : 'text-muted-foreground'}`}>
                <Icon name="pin" class="h-3.5 w-3.5 shrink-0" />
              </span>
              <div id="vo-label-show_offline_first" class="truncate text-xs text-foreground">
                {isZh ? '离线节点置顶' : 'Pin Offline First'}
              </div>
            </div>
            <GlassSwitch
              checked={offlineFirst}
              data-vo-sw="show_offline_first"
              aria-labelledby="vo-label-show_offline_first"
              onCheckedChange={(next) => setBooleanPreference('show_offline_first', next)}
            />
          </div>
        </div>
      </div>

      <div class="sg-vo-section">
        <div class="sg-vo-section-label">
          {isCard ? (isZh ? '卡片显示字段' : 'Card Fields') : (isZh ? '列表显示字段' : 'Table Columns')}
        </div>
        <div class="space-y-0.5">
          {fieldOptions.filter((option) => !option.admin || loggedIn.value === true).map((option) => {
            const disabled = option.key === 'show_tags' && !hasTags;
            const checked = !disabled && settings[option.key];
            const title = isZh ? (!isCard && option.tableZh || option.zh) : (!isCard && option.tableEn || option.en);
            return (
              <div class="sg-vo-row flex items-center justify-between gap-2.5 rounded-sm px-2 py-1.5 transition-colors hover:bg-[var(--hover-faint)]" key={option.key}>
                <div class="flex min-w-0 items-center gap-2">
                  <span data-vo-icon={option.key} class={`inline-flex shrink-0 items-center transition-colors duration-150 ${checked ? 'text-foreground' : 'text-muted-foreground'}`}>
                    <Icon name={option.icon} class="h-3.5 w-3.5 shrink-0" />
                  </span>
                  <div class="min-w-0">
                    <div id={`vo-label-${option.key}`} class="truncate text-xs text-foreground">{title}</div>
                    {option.key === 'show_tags' && (
                      <div id="vo-tags-unavailable" class="text-[10px] text-muted-foreground" hidden={hasTags}>
                        {isZh ? '暂无带标签的服务器' : 'No servers have tags'}
                      </div>
                    )}
                    {option.key === 'show_total_traffic' && (
                      <div class="mono-num truncate text-[10px] text-(--sg-subtle-fg)">
                        {isZh ? '↑ 上行 / ↓ 下行' : 'Up / Down'}
                      </div>
                    )}
                  </div>
                </div>
                <GlassSwitch
                  checked={checked}
                  disabled={disabled}
                  data-vo-sw={option.key}
                  aria-labelledby={`vo-label-${option.key}`}
                  aria-describedby={disabled ? 'vo-tags-unavailable' : undefined}
                  onCheckedChange={(next) => setBooleanPreference(option.key, next)}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
