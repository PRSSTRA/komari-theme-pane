import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { bilingual, t } from '../../core/i18n';
import { pinSaveFailure, saveFeaturedNodes } from '../../core/featured-nodes';
import { writePreferences } from '../../core/preferences';
import { MAP_SCALES, type MapScale } from '../../core/preference-values';
import {
  appearance, captureThemeSettingsWrite, displayOverrides, effectiveSettings, lang, loggedIn, mobileAppMode, nodes,
  setAppearance, setDisplayPreferences, siteSettings,
} from '../../core/store';
import type { DisplayPreferences, MapOverlapMode, RawThemeSettings } from '../../core/types';
import { Icon, type IconName } from '../../ui/icons';
import { GlassSwitch, SegmentedTabs } from '../../ui/primitives';
import { PinnedNodesList } from './PinnedNodesList';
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
const CARD = 'border rounded-md p-4';
const ROW = 'flex items-center justify-between gap-3';

export function ThemeDrawer({ open, invoker, mapOverlapMode, onOpenChange, onMapOverlapModeChange }: ThemeDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLElement>(null);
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
  const setOverlap = (mode: MapOverlapMode): void => {
    onMapOverlapModeChange(mode);
    writePreferences({ mapOverlapMode: mode });
  };
  const reset = (): void => {
    displayOverrides.value = {};
    onMapOverlapModeChange('cluster');
    writePreferences({ displayOverrides: {}, mapOverlapMode: 'cluster' });
  };

  return (
    <dialog ref={dialogRef} id="managed-drawer" data-open="false" closedby={mobileAppMode.value ? 'closerequest' : undefined} aria-labelledby="drawer-title" class="sg-native-dialog">
      <aside ref={panelRef} id="managed-drawer-panel" inert={!open} data-slot="drawer-content" class="bg-popover flex w-full max-w-sm flex-col overflow-hidden">
        <div class="sg-sheet-handle-bar" aria-hidden="true"><span class="sg-sheet-handle" /></div>
        <div class="sg-sheet-drag-head flex items-center justify-between gap-3 px-4 py-4 [[data-mobile-app=true]_&]:min-h-16">
          <h1 id="drawer-title" tabIndex={mobileAppMode.value ? -1 : undefined} autofocus={mobileAppMode.value} class={`flex items-center gap-2 text-sm font-semibold tracking-tight ${FOCUS_RING}`}>
            <Icon name="sliders" class="h-3.5 w-3.5 shrink-0" />
            <span>{text('主题配置', 'Theme Settings')}</span>
          </h1>
          {!mobileAppMode.value && <button id="btn-drawer-close" type="button" data-slot="button" data-variant="ghost" class={`sg-touch-close ${BUTTON} text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-8 w-8 items-center justify-center`} aria-label={text('关闭', 'Close')} onClick={() => onOpenChangeRef.current(false)}>
            <Icon name="close" class="h-4 w-4" />
          </button>}
        </div>
        <div class="sg-scroll-thin flex-1 space-y-4 overflow-y-auto px-4 pb-6 pt-2 text-xs">
          <div id="hero-title-field" class={CARD}>
            <div class={ROW}>
              <CardLabel icon="type" id="drawer-hero-label">{text('顶部标语', 'Hero Wordmark')}</CardLabel>
              <PreferenceSwitch id="sw-hero-wordmark" field="show_hero_wordmark" labelId="drawer-hero-label" />
            </div>
            {admin && <div id="hero-title-editor" inert={!settings.show_hero_wordmark} class={`mt-3 flex items-center gap-2 transition-opacity duration-200${settings.show_hero_wordmark ? '' : ' pointer-events-none opacity-45'}`}>
              <div id="hero-title-input-wrap" data-slot="input-group" class="rounded-lg border transition-colors flex h-8 min-w-0 flex-1 items-center px-3">
                <span class="sg-input-scale-slot">
                  <input data-slot="input-group-control" id="input-hero-title" type="text" maxLength={32} aria-labelledby="drawer-hero-label" placeholder="Komari Pane"
                    class="h-full w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground" value={settings.hero_title}
                    onInput={(event) => setTitle(event.currentTarget.value)} />
                </span>
              </div>
            </div>}
            <div class={`${ROW} mt-3`}>
              <span id="drawer-map-clock-label" class="text-muted-foreground">{text('导航栏时钟', 'Navbar Clock')}</span>
              <PreferenceSwitch field="show_map_clock" labelId="drawer-map-clock-label" />
            </div>
          </div>

          {admin && <PinnedNodesList lang={locale} nodes={nodes.value} pinned={settings.featured_nodes} onChange={(next) => {
            setSaveFailed(false);
            saveFeaturedNodes(next, 'drawer');
          }} />}

          <div id="managed-switches" class="space-y-4">
            <div class={CARD}>
              <div class={ROW}>
                <CardLabel icon="globe" id="drawer-map-label">{t(locale, 'mapTitle')}</CardLabel>
                <PreferenceSwitch field="show_world_map" labelId="drawer-map-label" />
              </div>
              <div id="drawer-map-subopts" inert={!settings.show_world_map} class={`mt-3 space-y-3 transition-opacity duration-200${settings.show_world_map ? '' : ' pointer-events-none opacity-45'}`}>
                <Choices labelId="drawer-map-overlap-label" label={text('同区策略', 'Overlap Strategy')} optionAttribute="data-overlap"
                  selected={mapOverlapMode} options={[['cluster', text('聚合', 'Cluster')], ['spread', text('微散开', 'Spread')]]} onSelect={setOverlap} />
                <MapScaleSlider label={text('地图大小', 'Map Size')} value={settings.map_scale} />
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

            <div class={`${CARD} space-y-3`}>
              <CardLabel icon="layers">{text('外观与性能', 'Appearance & Performance')}</CardLabel>
              <Choices labelId="drawer-appearance-label" label={text('外观主题', 'Appearance')} optionAttribute="data-drawer-appearance"
                selected={appearance.value} options={[['dark', text('暗黑', 'Dark')], ['light', text('明亮', 'Light')], ['system', text('跟随系统', 'System')]]} onSelect={setAppearance} />
              <Choices labelId="drawer-layout-density-label" label={text('布局密度', 'Layout Density')} optionAttribute="data-drawer-density"
                selected={settings.card_density} options={[['compact', text('紧凑', 'Compact')], ['comfortable', text('标准', 'Standard')], ['roomy', text('宽松', 'Roomy')]]}
                onSelect={(card_density) => setDisplayPreferences({ card_density })} />
              <div class={ROW}>
                <span id="drawer-transparency-label" class="text-muted-foreground">{text('低透明高性能模式', 'Reduce Transparency')}</span>
                <PreferenceSwitch field="reduce_transparency" labelId="drawer-transparency-label" />
              </div>
            </div>
          </div>

          <button id="btn-reset-display" type="button" data-slot="button" data-variant="outline" class={`${BUTTON} flex h-9 w-full items-center justify-center gap-2 border border-transparent px-3 text-xs font-medium text-muted-foreground hover:text-foreground`} onClick={reset}>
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
  return <span class="inline-flex items-center gap-2 text-xs font-semibold tracking-tight text-foreground">
    <Icon name={icon} class="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
    <span id={id}>{children}</span>
  </span>;
}

type BooleanField = { [K in keyof DisplayPreferences]: DisplayPreferences[K] extends boolean ? K : never }[keyof DisplayPreferences];
function PreferenceSwitch({ field, labelId, id }: { field: BooleanField; labelId: string; id?: string }) {
  return <GlassSwitch id={id} data-sw={field} checked={effectiveSettings.value[field]} aria-labelledby={labelId}
    onCheckedChange={(checked) => setDisplayPreferences({ [field]: checked })} />;
}

function MapScaleSlider({ label, value }: { label: string; value: MapScale }) {
  const position = MAP_SCALES.indexOf(value) / (MAP_SCALES.length - 1);
  return <div class="space-y-2">
    <label for="drawer-map-scale" class="block text-[11px] text-muted-foreground">{label}</label>
    <div data-slot="tabs-list" data-variant="default" class="sg-map-scale grid h-8 items-center rounded-lg bg-muted">
      <div aria-hidden="true" class="flex justify-between text-muted-foreground">
        {MAP_SCALES.map((scale) => <span key={scale} class={`size-1 rounded-full bg-current ${scale === value ? 'invisible' : 'opacity-60'}`} />)}
      </div>
      <span aria-hidden="true" data-slot="tabs-trigger" data-active="true" style={{ '--position': position }}
        class="grid h-full place-items-center border text-xs font-medium text-foreground tabular-nums">{value}%</span>
      <input id="drawer-map-scale" type="range" min={MAP_SCALES[0]} max={MAP_SCALES.at(-1)} step={25}
        value={value} aria-valuetext={`${value}%`} class="h-8 w-full min-w-0 cursor-pointer appearance-none opacity-0"
        onInput={(event) => setDisplayPreferences({ map_scale: event.currentTarget.value as MapScale })} />
    </div>
  </div>;
}

function Choices<Value extends string>({ id, labelId, label, optionAttribute, selected, options, onSelect }: {
  id?: string; labelId: string; label: string; optionAttribute: `data-${string}`;
  selected: Value; options: readonly (readonly [Value, string])[]; onSelect: (value: Value) => void;
}) {
  return <div id={id} class="space-y-2">
    <div id={labelId} class="text-[11px] text-muted-foreground">{label}</div>
    <SegmentedTabs ariaLabelledBy={labelId} class="flex h-8 w-full" optionAttribute={optionAttribute} fullWidth
      options={options.map(([value, label]) => ({ value, label }))} selected={selected} onSelect={onSelect} />
  </div>;
}

export default ThemeDrawer;
