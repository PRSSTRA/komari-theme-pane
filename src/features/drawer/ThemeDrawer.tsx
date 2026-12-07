import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { mountLoadingEffectPreviews } from '../../canvas/loading-controller';
import { EFFECT_META, LOADING_EFFECTS } from '../../canvas/loading-effects';
import { bilingual } from '../../core/i18n';
import { saveThemeSettings } from '../../core/komari';
import {
  cacheLoadingEffect,
  mergeDisplayPreferences,
  readPreferences,
  restoreSiteDisplayDefaults,
  writePreferences,
  type DisplayPreferenceOverrides,
} from '../../core/preferences';
import type {
  DisplayPreferences,
  LangCode,
  LoadingEffect,
  MapOverlapMode,
  NormalizedNode,
  RawThemeSettings,
  SiteManagedSettings,
} from '../../core/types';
import { Icon } from '../../ui/icons';
import { GlassSwitch } from '../../ui/primitives';
import { TactileButton } from '../../ui/tactile';
import { PinnedNodesList } from './PinnedNodesList';
import { HERO_REPLAY_EVENT } from '../header/HeroWordmark';
import { createDialogLifecycle, type DialogLifecycleController } from '../mobile/dialogLifecycle';

export interface ThemeDrawerProps {
  readonly open: boolean;
  readonly invoker?: HTMLElement | null;
  readonly loggedIn: boolean;
  readonly nodes: readonly NormalizedNode[];
  readonly settings: SiteManagedSettings;
  readonly displayPreferences: DisplayPreferences;
  readonly siteDefaults: DisplayPreferenceOverrides;
  readonly lang?: LangCode;
  readonly mobileAppMode?: boolean;
  readonly mobileWordmarkDefault?: boolean;
  readonly mapOverlapMode?: MapOverlapMode;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDisplayChange?: (changes: DisplayPreferenceOverrides) => void;
  readonly onLoadingEffectChange?: (effect: LoadingEffect) => void;
  readonly onMapOverlapModeChange?: (mode: MapOverlapMode) => void;
  readonly onRestoreDefaults?: () => void;
  readonly saveSettings?: typeof saveThemeSettings;
  readonly onSettingsSaved?: (changes: RawThemeSettings) => void;
}

type BooleanPreference = {
  readonly key: keyof Pick<DisplayPreferences,
    | 'show_summary_bar' | 'show_event_feed' | 'show_world_map' | 'show_map_clock'
    | 'show_solar_terminator' | 'show_offline_first' | 'show_total_traffic' | 'show_tags'
    | 'show_pricing' | 'show_traffic_bar' | 'show_load_temp' | 'reduce_transparency'
    | 'show_hero_wordmark' | 'mobile_overview_inline'>;
  readonly zh: string;
  readonly en: string;
};

const BOOLEAN_PREFERENCES: readonly BooleanPreference[] = [
  { key: 'show_summary_bar', zh: '显示网络与流量', en: 'Show network and traffic' },
  { key: 'show_event_feed', zh: '显示实时事件', en: 'Show live events' },
  { key: 'show_world_map', zh: '显示全球地图', en: 'Show world map' },
  { key: 'show_map_clock', zh: '显示地图时钟', en: 'Show map clock' },
  { key: 'show_solar_terminator', zh: '显示晨昏线', en: 'Show solar terminator' },
  { key: 'show_offline_first', zh: '离线节点优先', en: 'Offline nodes first' },
  { key: 'show_total_traffic', zh: '显示累计流量', en: 'Show total traffic' },
  { key: 'show_tags', zh: '显示节点标签', en: 'Show node tags' },
  { key: 'show_pricing', zh: '显示计费信息', en: 'Show billing details' },
  { key: 'show_traffic_bar', zh: '显示流量进度', en: 'Show traffic bars' },
  { key: 'show_load_temp', zh: '显示负载与温度', en: 'Show load and temperature' },
  { key: 'reduce_transparency', zh: '降低透明效果', en: 'Reduce transparency' },
  { key: 'show_hero_wordmark', zh: '显示顶部标语', en: 'Show hero wordmark' },
  { key: 'mobile_overview_inline', zh: '移动端合并概览', en: 'Merge mobile overview' },
];

interface ManagedDraft {
  readonly heroTitle: string;
  readonly featuredNodes: readonly string[];
  readonly siteNotice: string;
  readonly loadingEffect: LoadingEffect;
  readonly mobileWordmark: boolean;
}

export function ThemeDrawer({
  open,
  invoker,
  loggedIn,
  nodes,
  settings,
  displayPreferences,
  siteDefaults,
  lang = 'zh-CN',
  mobileAppMode = false,
  mobileWordmarkDefault = false,
  mapOverlapMode,
  onOpenChange,
  onDisplayChange,
  onLoadingEffectChange,
  onMapOverlapModeChange,
  onRestoreDefaults,
  saveSettings = saveThemeSettings,
  onSettingsSaved,
}: ThemeDrawerProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const previewRef = useRef<HTMLDivElement>(null);
  const lifecycleRef = useRef<DialogLifecycleController | null>(null);
  const invokerRef = useRef(invoker);
  const initializedOpenRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  const previousLoggedInRef = useRef(loggedIn);
  const [display, setDisplay] = useState(displayPreferences);
  const [managed, setManaged] = useState<ManagedDraft>(() => draftFrom(settings, mobileWordmarkDefault));
  const [overlapMode, setOverlapMode] = useState<MapOverlapMode>(() => storedOverlapMode(mapOverlapMode));
  const [previewEffect, setPreviewEffect] = useState<LoadingEffect>(settings.loading_effect);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  onOpenChangeRef.current = onOpenChange;
  invokerRef.current = invoker;

  useEffect(() => {
    if (open && !initializedOpenRef.current) {
      setDisplay(displayPreferences);
      setManaged(draftFrom(settings, mobileWordmarkDefault));
      setPreviewEffect(settings.loading_effect);
      setOverlapMode(storedOverlapMode(mapOverlapMode));
      setStatus('');
    }
    initializedOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    if (open) setDisplay(displayPreferences);
  }, [open, displayPreferences]);

  useEffect(() => {
    if (loggedIn && !previousLoggedInRef.current) {
      setManaged(draftFrom(settings, mobileWordmarkDefault));
      setStatus('');
    }
    previousLoggedInRef.current = loggedIn;
  }, [loggedIn, settings, mobileWordmarkDefault]);


  useEffect(() => {
    const dialog = dialogRef.current;
    const panel = panelRef.current;
    if (!dialog || !panel) return;
    const lifecycle = createDialogLifecycle({
      dialog,
      panel,
      scrollElement: () => panel.querySelector<HTMLElement>('.sg-scroll-thin'),
      onRequestClose: () => onOpenChangeRef.current(false),
      initialFocus: () => document.getElementById('btn-drawer-close'),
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
    controller.redrawAll();
    return () => controller.destroy();
  }, [open]);

  const updateDisplay = (changes: DisplayPreferenceOverrides): void => {
    setDisplay((current) => ({ ...current, ...changes }));
    onDisplayChange?.(changes);
  };
  const selectManagedEffect = (effect: LoadingEffect): void => {
    if (!loggedIn) return;
    setManaged((current) => ({ ...current, loadingEffect: effect }));
  };
  const selectPreviewEffect = (effect: LoadingEffect): void => {
    if (loggedIn) return;
    setPreviewEffect(effect);
  };
  const selectOverlapMode = (mode: MapOverlapMode): void => {
    setOverlapMode(mode);
    writePreferences({ mapOverlapMode: mode });
    onMapOverlapModeChange?.(mode);
  };
  const restoreDefaults = (): void => {
    const restored = mergeDisplayPreferences(siteDefaults, {}, mobileAppMode, mobileWordmarkDefault);
    setDisplay(restored);
    if (onRestoreDefaults) onRestoreDefaults();
    else restoreSiteDisplayDefaults(siteDefaults, mobileAppMode, mobileWordmarkDefault);
    setStatus(bilingual(lang, '已恢复站点默认。', 'Site defaults restored.'));
  };
  const saveManaged = async (): Promise<void> => {
    if (!loggedIn || saving) return;
    setSaving(true);
    setStatus('');
    const changes: RawThemeSettings = {
      hero_title: managed.heroTitle.trim() || 'Komari Pane',
      featured_nodes: [...managed.featuredNodes],
      site_notice: managed.siteNotice,
      loading_effect: managed.loadingEffect,
      default_mobile_show_wordmark: managed.mobileWordmark,
    };
    try {
      await saveSettings(changes);
      cacheLoadingEffect(managed.loadingEffect);
      onLoadingEffectChange?.(managed.loadingEffect);
      onSettingsSaved?.(changes);
      setStatus(bilingual(lang, '主题配置已保存。', 'Theme settings saved.'));
    } catch {
      setStatus(bilingual(lang, '保存失败，请稍后重试。', 'Could not save. Try again later.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <dialog ref={dialogRef} id="managed-drawer" data-open="false" aria-labelledby="drawer-title" class="sg-native-dialog">
      <aside ref={panelRef} id="managed-drawer-panel" inert={!open} data-slot="drawer-content" class="bg-popover flex w-full max-w-sm flex-col overflow-hidden">
        <div class="sg-sheet-handle-bar" aria-hidden="true"><span class="sg-sheet-handle" /></div>
        <div class="sg-sheet-drag-head flex items-center justify-between gap-3 px-5 py-4">
          <h1 id="drawer-title" class="flex items-center gap-2 text-sm font-semibold tracking-tight">
            <Icon name="sliders" class="h-3.5 w-3.5 shrink-0" />
            {bilingual(lang, '主题配置', 'Theme settings')}
          </h1>
          <TactileButton id="btn-drawer-close" type="button" class="sg-touch-close rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-7 w-7 items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" aria-label={bilingual(lang, '关闭', 'Close')} onClick={() => onOpenChangeRef.current(false)}>
            <Icon name="close" class="h-4 w-4" />
          </TactileButton>
        </div>
        <div class="sg-scroll-thin flex-1 space-y-3 overflow-y-auto px-4 py-4 text-xs">
          {loggedIn && <section class="border space-y-3 rounded-md p-3.5" aria-labelledby="managed-content-title">
            <h2 id="managed-content-title" class="flex items-center gap-1.5 text-xs font-semibold tracking-tight"><Icon name="type" class="h-3.5 w-3.5 text-muted-foreground" />{bilingual(lang, '站点内容', 'Site content')}</h2>
            <label class="space-y-1.5 block" for="input-hero-title"><span class="block text-[11px] text-muted-foreground">{bilingual(lang, '顶部自定义标语', 'Hero wordmark')}</span><input id="input-hero-title" type="text" maxLength={32} value={managed.heroTitle} class="rounded-lg border h-8 w-full px-2.5 text-xs outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onInput={(event) => setManaged((current) => ({ ...current, heroTitle: event.currentTarget.value }))} /></label>
            <TactileButton id="btn-replay-hero" data-slot="button" data-variant="outline"
              class="rounded-lg border border-transparent inline-flex h-8 items-center px-2.5 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)"
              title={bilingual(lang, '重播顶部标语动画', 'Replay wordmark animation')}
              onClick={() => window.dispatchEvent(new Event(HERO_REPLAY_EVENT))}>{bilingual(lang, '重播入场', 'Replay entrance')}</TactileButton>
            <label class="space-y-1.5 block" for="input-site-notice"><span class="block text-[11px] text-muted-foreground">{bilingual(lang, '公告', 'Announcement')}</span><textarea id="input-site-notice" value={managed.siteNotice} rows={3} class="rounded-lg border w-full resize-y px-2.5 py-2 text-xs outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onInput={(event) => setManaged((current) => ({ ...current, siteNotice: event.currentTarget.value }))} /></label>
            <SwitchRow id="sw-mobile-wordmark" checked={managed.mobileWordmark} label={bilingual(lang, '移动端默认显示标语', 'Show wordmark on mobile by default')} onChange={(checked) => setManaged((current) => ({ ...current, mobileWordmark: checked }))} />
          </section>}

          <PinnedNodesList loggedIn={loggedIn} lang={lang} nodes={nodes} pinned={managed.featuredNodes} onChange={(featuredNodes) => setManaged((current) => ({ ...current, featuredNodes }))} />

          <section class="border space-y-3 rounded-md p-3.5" aria-labelledby="display-title">
            <h2 id="display-title" class="flex items-center gap-1.5 text-xs font-semibold tracking-tight"><Icon name="monitor" class="h-3.5 w-3.5 text-muted-foreground" />{bilingual(lang, '本机显示偏好', 'Local display preferences')}</h2>
            <div class="grid grid-cols-2 gap-2">
              <SelectField id="drawer-view" label={bilingual(lang, '节点视图', 'Node view')} value={display.view} onChange={(value) => updateDisplay({ view: value === 'table' ? 'table' : 'card' })} options={[[bilingual(lang, '卡片', 'Cards'), 'card'], [bilingual(lang, '列表', 'Table'), 'table']]} />
              <SelectField id="drawer-density" label={bilingual(lang, '布局密度', 'Layout density')} value={display.card_density} onChange={(value) => updateDisplay({ card_density: value === 'compact' || value === 'roomy' ? value : 'comfortable' })} options={[[bilingual(lang, '紧凑', 'Compact'), 'compact'], [bilingual(lang, '标准', 'Standard'), 'comfortable'], [bilingual(lang, '宽松', 'Roomy'), 'roomy']]} />
            </div>
            <label class="flex items-center justify-between gap-3" for="drawer-refresh"><span id="drawer-refresh-label">{bilingual(lang, '刷新间隔（秒）', 'Refresh interval (s)')}</span><input id="drawer-refresh" type="number" min={0} max={60} value={display.refresh_interval} class="rounded-lg border h-8 w-20 px-2 text-xs outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isInteger(value) && (value === 0 || value >= 1 && value <= 60)) updateDisplay({ refresh_interval: value }); }} /></label>
            {BOOLEAN_PREFERENCES.map((item) => <SwitchRow key={item.key} id={`drawer-${item.key}`} checked={display[item.key]} label={bilingual(lang, item.zh, item.en)} onChange={(checked) => updateDisplay({ [item.key]: checked })} />)}
            <div class="space-y-1.5">
              <span id="drawer-map-overlap-label" class="block text-[11px]">{bilingual(lang, '同区策略', 'Overlap strategy')}</span>
              <div role="group" aria-labelledby="drawer-map-overlap-label" class="grid grid-cols-2 gap-2">
                {(['cluster', 'spread'] as const).map((mode) => (
                  <button key={mode} type="button" data-overlap={mode} aria-pressed={overlapMode === mode} class="rounded-lg border h-8 px-2 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={() => selectOverlapMode(mode)}>
                    {mode === 'cluster' ? bilingual(lang, '聚合', 'Cluster') : bilingual(lang, '微散开', 'Spread')}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section class="border space-y-2.5 rounded-md p-3.5" aria-labelledby="loading-effect-title">
            <h2 id="loading-effect-title" class="flex items-center gap-1.5 text-xs font-semibold tracking-tight"><Icon name="activity" class="h-3.5 w-3.5 text-muted-foreground" />{bilingual(lang, '加载动画', 'Loading animation')}</h2>
            <div ref={previewRef} class="grid grid-cols-2 gap-2">
              {LOADING_EFFECTS.map((effect) => {
                const selected = loggedIn ? managed.loadingEffect === effect : previewEffect === effect;
                return <button key={effect} type="button" data-loading-effect={effect} data-selected={String(selected)} aria-pressed={selected} class="rounded-sm border relative h-14 overflow-hidden text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={() => loggedIn ? selectManagedEffect(effect) : selectPreviewEffect(effect)}>
                  <canvas aria-hidden="true" class="sg-loader-option-canvas absolute inset-0 h-full w-full" />
                  <span class="relative z-10 px-2 text-[10.5px] font-medium">{lang === 'zh-CN' ? EFFECT_META[effect].zh : EFFECT_META[effect].en}</span>
                </button>;
              })}
            </div>
          </section>

          <TactileButton id="btn-reset-display" type="button" class="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={restoreDefaults}><Icon name="reset" class="h-3.5 w-3.5" />{bilingual(lang, '恢复站点默认', 'Restore site defaults')}</TactileButton>
          {loggedIn && <TactileButton id="btn-save-managed" type="button" disabled={saving} class="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-transparent bg-primary px-3 text-xs font-medium text-primary-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onClick={() => void saveManaged()}><Icon name="check" class="h-3.5 w-3.5" />{saving ? bilingual(lang, '正在保存…', 'Saving…') : bilingual(lang, '保存主题配置', 'Save theme settings')}</TactileButton>}
          <p id="settings-status" role="status" class="empty:hidden text-xs text-muted-foreground">{status}</p>
        </div>
      </aside>
    </dialog>
  );
}

function SwitchRow({ id, checked, label, onChange }: { readonly id: string; readonly checked: boolean; readonly label: string; readonly onChange: (checked: boolean) => void }) {
  return <div class="flex items-center justify-between gap-3"><span id={`${id}-label`}>{label}</span><GlassSwitch checked={checked} aria-labelledby={`${id}-label`} onCheckedChange={onChange} /></div>;
}

function SelectField({ id, label, value, options, onChange }: { readonly id: string; readonly label: string; readonly value: string; readonly options: readonly (readonly [string, string])[]; readonly onChange: (value: string) => void }) {
  const change: JSX.GenericEventHandler<HTMLSelectElement> = (event) => onChange(event.currentTarget.value);
  return <label for={id} class="space-y-1.5"><span class="block text-[11px] text-muted-foreground">{label}</span><select id={id} value={value} class="rounded-lg border h-8 w-full px-2 text-xs outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" onChange={change}>{options.map(([text, option]) => <option key={option} value={option}>{text}</option>)}</select></label>;
}

function draftFrom(settings: SiteManagedSettings, mobileWordmark: boolean): ManagedDraft {
  return { heroTitle: settings.hero_title, featuredNodes: settings.featured_nodes, siteNotice: settings.site_notice, loadingEffect: settings.loading_effect, mobileWordmark };
}

function storedOverlapMode(value?: MapOverlapMode): MapOverlapMode {
  if (value) return value;
  return readPreferences().mapOverlapMode === 'spread' ? 'spread' : 'cluster';
}

export default ThemeDrawer;
