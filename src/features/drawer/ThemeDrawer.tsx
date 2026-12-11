import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { mountLoadingEffectPreviews } from '../../canvas/loading-controller';
import { EFFECT_META } from '../../canvas/loading-effects';
import { LOADING_EFFECTS } from '../../core/preference-values';
import { formatRefreshBadge } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import { pinSaveFailure, saveFeaturedNodes } from '../../core/featured-nodes';
import { cacheLoadingEffect, REFRESH_PRESET_SECONDS, writePreferences } from '../../core/preferences';
import {
  appearance, captureThemeSettingsWrite, displayOverrides, effectiveSettings, lang, loggedIn, mobileAppMode, nodes, privateSite,
  setAppearance, setDisplayPreferences, setRefreshInterval, siteSettings,
} from '../../core/store';
import type { DisplayPreferences, LoadingEffect, MapOverlapMode, RawThemeSettings } from '../../core/types';
import { Icon, type IconName } from '../../ui/icons';
import { GlassSwitch, SegmentedTabs } from '../../ui/primitives';
import { PinnedNodesList } from './PinnedNodesList';
import { HERO_REPLAY_EVENT } from '../header/HeroWordmark';
import { createDialogLifecycle, type DialogLifecycleController } from '../mobile/dialogLifecycle';

interface ThemeDrawerProps {
  readonly open: boolean;
  readonly invoker?: HTMLElement | null;
  readonly mapOverlapMode: MapOverlapMode;
  readonly onOpenChange: (open: boolean) => void;
  readonly onMapOverlapModeChange: (mode: MapOverlapMode) => void;
}

const FOCUS_RING = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';
const BUTTON = `rounded-lg cursor-pointer transition-colors ${FOCUS_RING}`;
const CARD = 'border rounded-md p-3.5';
const ROW = 'flex items-center justify-between gap-3';

function replayHero(): void {
  window.dispatchEvent(new Event(HERO_REPLAY_EVENT));
}

export function ThemeDrawer({ open, invoker, mapOverlapMode, onOpenChange, onMapOverlapModeChange }: ThemeDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const lifecycleRef = useRef<DialogLifecycleController | null>(null);
  const invokerRef = useRef(invoker);
  const onOpenChangeRef = useRef(onOpenChange);
  const titleTimer = useRef<number>();
  const [saveFailed, setSaveFailed] = useState(false);
  const admin = loggedIn.value;
  const settings = effectiveSettings.value;
  const locale = lang.value;
  const text = (zh: string, en: string) => bilingual(locale, zh, en);
  onOpenChangeRef.current = onOpenChange;
  invokerRef.current = invoker;

  useEffect(() => () => window.clearTimeout(titleTimer.current), [admin]);

  useEffect(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!dialog || !panel) return;
    const lifecycle = createDialogLifecycle({
      dialog,
      panel,
      scrollElement: () => panel.querySelector<HTMLElement>('.sg-scroll-thin'),
      onRequestClose: () => onOpenChangeRef.current(false),
      initialFocus: (sheetMode) => panel.querySelector<HTMLElement>(sheetMode ? '#drawer-title' : '#btn-drawer-close'),
    });
    lifecycleRef.current = lifecycle;
    return () => {
      lifecycleRef.current = null;
      lifecycle.dispose();
    };
  }, []);

  useEffect(() => {
    const lifecycle = lifecycleRef.current;
    if (!lifecycle) return;
    if (open) lifecycle.present(invokerRef.current);
    else lifecycle.dismiss();
  }, [open]);

  useEffect(() => {
    if (!open || !previewRef.current) return;
    const controller = mountLoadingEffectPreviews(previewRef.current);
    return () => controller.destroy();
  }, [open, admin]);

  const save = async (changes: RawThemeSettings, write = captureThemeSettingsWrite()): Promise<boolean> => {
    try {
      const saved = await write(changes);
      if (saved) setSaveFailed(false);
      return saved;
    } catch {
      setSaveFailed(true);
      return false;
    }
  };
  const setTitle = (hero_title: string): void => {
    siteSettings.value = { ...siteSettings.peek(), hero_title };
    window.clearTimeout(titleTimer.current);
    const write = captureThemeSettingsWrite();
    titleTimer.current = window.setTimeout(() => void save({ hero_title }, write), 450);
  };
  const setEffect = async (loading_effect: LoadingEffect): Promise<void> => {
    if (!await save({ loading_effect })) return;
    siteSettings.value = { ...siteSettings.peek(), loading_effect };
    cacheLoadingEffect(loading_effect);
  };
  const setOverlap = (mode: MapOverlapMode): void => {
    onMapOverlapModeChange(mode);
    writePreferences({ mapOverlapMode: mode });
  };
  const reset = (): void => {
    displayOverrides.value = {};
    onMapOverlapModeChange('cluster');
    writePreferences({ displayOverrides: {}, mapOverlapMode: 'cluster' });
  };
  const refresh = settings.refresh_interval;
  const refreshBadge = REFRESH_PRESET_SECONDS.some((value) => value === refresh)
    ? formatRefreshBadge(refresh, locale) : text(`自定义 ${refresh}s`, `Custom ${refresh}s`);

  return (
    <dialog ref={dialogRef} id="managed-drawer" data-open="false" closedby={mobileAppMode.value ? 'closerequest' : undefined} aria-labelledby="drawer-title" class="sg-native-dialog">
      <aside ref={panelRef} id="managed-drawer-panel" inert={!open} data-slot="drawer-content" class="bg-popover flex w-full max-w-sm flex-col overflow-hidden">
        <div class="sg-sheet-handle-bar" aria-hidden="true"><span class="sg-sheet-handle" /></div>
        <div class="sg-sheet-drag-head flex items-center justify-between gap-3 px-5 py-4 [[data-mobile-app=true]_&]:min-h-16">
          <h1 id="drawer-title" tabIndex={mobileAppMode.value ? -1 : undefined} autofocus={mobileAppMode.value} class={`flex items-center gap-2 text-sm font-semibold tracking-tight ${FOCUS_RING}`}>
            <Icon name="sliders" class="h-3.5 w-3.5 shrink-0" />
            <span>{text('主题配置', 'Theme Settings')}</span>
          </h1>
          {!mobileAppMode.value && <button id="btn-drawer-close" type="button" data-slot="button" data-variant="ghost" class={`sg-touch-close ${BUTTON} text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-7 w-7 items-center justify-center`} aria-label={text('关闭', 'Close')} onClick={() => onOpenChangeRef.current(false)}>
            <Icon name="close" class="h-4 w-4" />
          </button>}
        </div>
        <div class="sg-scroll-thin flex-1 space-y-3 overflow-y-auto px-4 py-4 text-xs">
          <div id="hero-title-field" class={CARD}>
            <div class={ROW}>
              <CardLabel icon="type" id="drawer-hero-label">{text('顶部标语', 'Hero Wordmark')}</CardLabel>
              <PreferenceSwitch id="sw-hero-wordmark" field="show_hero_wordmark" labelId="drawer-hero-label" />
            </div>
            {admin && <div id="hero-title-editor" inert={!settings.show_hero_wordmark} class={`mt-3 flex items-center gap-2 transition-opacity duration-200${settings.show_hero_wordmark ? '' : ' pointer-events-none opacity-45'}`}>
              <div id="hero-title-input-wrap" data-slot="input-group" class="rounded-lg border transition-colors flex h-8 min-w-0 flex-1 items-center px-2.5">
                <span class="sg-input-scale-slot">
                  <input data-slot="input-group-control" id="input-hero-title" type="text" maxLength={32} aria-labelledby="drawer-hero-label" placeholder="Komari Pane"
                    class="h-full w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground" value={settings.hero_title}
                    onInput={(event) => setTitle(event.currentTarget.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); replayHero(); } }} />
                </span>
              </div>
              <button id="btn-replay-hero" type="button" data-slot="button" data-variant="outline"
                class={`${BUTTON} border border-transparent inline-flex h-8 shrink-0 items-center whitespace-nowrap px-2.5 text-[11px] font-medium`}
                data-tooltip={text('重播顶部标语动画', 'Replay wordmark animation')} onClick={replayHero}>{text('重播入场', 'Replay')}</button>
            </div>}
          </div>

          {admin && <PinnedNodesList lang={locale} nodes={nodes.value} pinned={settings.featured_nodes} onChange={(next) => {
            setSaveFailed(false);
            saveFeaturedNodes(next, 'drawer');
          }} />}

          <div id="managed-switches" class="space-y-3">
            <div class={CARD}>
              <div class={ROW}>
                <CardLabel icon="overview-desktop" id="drawer-overview-merge-label">
                  {mobileAppMode.value ? text('合并概览与节点', 'Merge Overview & Nodes') : text('窄屏合并概览', 'Merge Narrow Overview')}
                </CardLabel>
                <PreferenceSwitch field="mobile_overview_inline" labelId="drawer-overview-merge-label" />
              </div>
            </div>

            <div class={CARD}>
              <div class={ROW}>
                <CardLabel icon="globe" id="drawer-map-label">{t(locale, 'mapTitle')}</CardLabel>
                <PreferenceSwitch field="show_world_map" labelId="drawer-map-label" />
              </div>
              <div id="drawer-map-subopts" class={`mt-3 space-y-2.5 transition-opacity duration-200${settings.show_world_map ? '' : ' pointer-events-none opacity-45'}`}>
                <Choices labelId="drawer-map-overlap-label" label={text('同区策略', 'Overlap Strategy')} optionAttribute="data-overlap"
                  selected={mapOverlapMode} options={[['cluster', text('聚合', 'Cluster')], ['spread', text('微散开', 'Spread')]]} onSelect={setOverlap} />
                <div class={`${ROW} pt-0.5`}>
                  <span id="drawer-map-clock-label" class="text-muted-foreground">{text('地图时间显示', 'Map Clock')}</span>
                  <PreferenceSwitch field="show_map_clock" labelId="drawer-map-clock-label" />
                </div>
                <div class={ROW}>
                  <span id="drawer-terminator-label" class="text-muted-foreground">{text('地图昼夜晨昏线', 'Solar Terminator')}</span>
                  <PreferenceSwitch field="show_solar_terminator" labelId="drawer-terminator-label" />
                </div>
              </div>
            </div>

            {([['show_summary_bar', 'activity', 'networkTitle'], ['show_event_feed', 'radio', 'eventsTitle']] as const).map(([field, icon, key]) => (
              <div key={field} class={CARD}>
                <div class={ROW}>
                  <CardLabel icon={icon} id={`drawer-${key}`}>{t(locale, key)}</CardLabel>
                  <PreferenceSwitch field={field} labelId={`drawer-${key}`} />
                </div>
              </div>
            ))}

            <div class={`${CARD} space-y-2.5`}>
              <CardLabel icon="layers">{text('外观与性能', 'Appearance & Performance')}</CardLabel>
              <Choices labelId="drawer-appearance-label" label={text('外观主题', 'Appearance')} optionAttribute="data-drawer-appearance"
                selected={appearance.value} options={[['dark', text('暗黑', 'Dark')], ['light', text('明亮', 'Light')], ['system', text('跟随系统', 'System')]]} onSelect={setAppearance} />
              <Choices labelId="drawer-layout-density-label" label={text('布局密度', 'Layout Density')} optionAttribute="data-drawer-density"
                selected={settings.card_density} options={[['compact', text('紧凑', 'Compact')], ['comfortable', text('标准', 'Standard')], ['roomy', text('宽松', 'Roomy')]]}
                onSelect={(card_density) => setDisplayPreferences({ card_density })} />
              {!privateSite.value && <Choices id="drawer-refresh-interval-field" labelId="drawer-refresh-interval-label" label={text('刷新频率', 'Refresh Interval')}
                badge={refreshBadge} optionAttribute="data-drawer-refresh" selected={String(refresh)}
                options={REFRESH_PRESET_SECONDS.map((value) => [String(value), value ? `${value}s` : text('暂停', 'Pause')])}
                onSelect={setRefreshInterval} />}
              {admin && <div id="drawer-loading-effects-field" class="space-y-1.5 pb-1">
                <div id="drawer-loading-effects-label" class="text-[11px] text-muted-foreground">{text('加载动画', 'Loading Animation')}</div>
                <div ref={previewRef} id="drawer-loading-effects" role="radiogroup" aria-labelledby="drawer-loading-effects-label" class="space-y-1.5">
                  {LOADING_EFFECTS.map((effect) => {
                    const active = settings.loading_effect === effect;
                    return <button key={effect} type="button" role="radio" data-loading-effect={effect} data-active={String(active)} aria-checked={active}
                      aria-label={text(EFFECT_META[effect].zh, EFFECT_META[effect].en)} class="sg-loader-option" onClick={() => void setEffect(effect)}>
                      <canvas class="sg-loader-option-canvas" aria-hidden="true" />
                      <span class="sg-loader-option-check" aria-hidden="true">
                        <svg class="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2.5 6.2 2.3 2.3 4.7-5" /></svg>
                      </span>
                    </button>;
                  })}
                </div>
              </div>}
              <div class={ROW}>
                <span id="drawer-transparency-label" class="text-muted-foreground">{text('低透明高性能模式', 'Reduce Transparency')}</span>
                <PreferenceSwitch field="reduce_transparency" labelId="drawer-transparency-label" />
              </div>
            </div>
          </div>

          <button id="btn-reset-display" type="button" data-slot="button" data-variant="outline" class={`${BUTTON} flex h-9 w-full items-center justify-center gap-1.5 border border-transparent px-3 text-xs font-medium text-muted-foreground hover:text-foreground`} onClick={reset}>
            <Icon name="reset" class="h-3.5 w-3.5 shrink-0" />
            <span id="btn-reset-display-label">{text('恢复站点默认', 'Restore site defaults')}</span>
          </button>
          <p id="settings-status" role="status" class="empty:hidden text-(--sg-danger)">{admin && (saveFailed || pinSaveFailure.value === 'drawer') ? text('未能保存主题配置', 'Theme settings could not be saved') : ''}</p>
        </div>
      </aside>
    </dialog>
  );
}

function CardLabel({ icon, id, children }: { icon: IconName; id?: string; children: ComponentChildren }) {
  return <span class="inline-flex items-center gap-1.5 text-xs font-semibold tracking-tight text-foreground">
    <Icon name={icon} class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    <span id={id}>{children}</span>
  </span>;
}

type BooleanField = { [K in keyof DisplayPreferences]: DisplayPreferences[K] extends boolean ? K : never }[keyof DisplayPreferences];
function PreferenceSwitch({ field, labelId, id }: { field: BooleanField; labelId: string; id?: string }) {
  return <GlassSwitch id={id} data-sw={field} checked={effectiveSettings.value[field]} aria-labelledby={labelId}
    onCheckedChange={(checked) => setDisplayPreferences({ [field]: checked })} />;
}

function Choices<Value extends string>({ id, labelId, label, badge, optionAttribute, selected, options, onSelect }: {
  id?: string; labelId: string; label: string; badge?: string; optionAttribute: `data-${string}`;
  selected: Value; options: readonly (readonly [Value, string])[]; onSelect: (value: Value) => void;
}) {
  return <div id={id} class="space-y-1.5">
    {badge ? <div class="flex items-center justify-between gap-2">
      <span id={labelId} class="text-[11px] text-muted-foreground">{label}</span>
      <span id="drawer-refresh-interval-val" class="mono-num text-[11px] text-(--sg-subtle-fg)">{badge}</span>
    </div> : <div id={labelId} class="text-[11px] text-muted-foreground">{label}</div>}
    <SegmentedTabs ariaLabelledBy={labelId} class="flex h-8 w-full" optionAttribute={optionAttribute} fullWidth
      options={options.map(([value, label]) => ({ value, label }))} selected={selected} onSelect={onSelect} />
  </div>;
}

export default ThemeDrawer;
