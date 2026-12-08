import { effect } from '@preact/signals';
import { LOADING_INDICATOR_DELAY_MS, type GlobalLoader } from '../canvas/loading-controller';
import type {
  DevPreviewBridge,
  DetailTab,
  HistoryHours,
  LoadingEffect,
  NormalizedNode,
  ResolvedTheme,
} from '../core/types';
import { parseInstancePath } from '../core/route';
import { activeModal, mobileAppMode } from '../core/store';

const PREVIEW_NODE_ID = 'preview-node-1';
const EFFECTS = [
  ['drive', 'Drive'],
  ['blade', '光刃'],
  ['radar', '探测'],
  ['ripple', '涟漪'],
  ['chart', '流量柱'],
  ['telemetry', '负载波'],
] as const satisfies ReadonlyArray<readonly [LoadingEffect, string]>;
const TAB_CLASS = 'inline-flex h-full cursor-pointer items-center justify-center rounded-sm border border-transparent px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';
const ACTION_CLASS = 'rounded-lg cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) border border-transparent inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap px-2.5 text-xs font-medium';
const GROUP_CLASS = 'inline-flex h-8 items-center gap-0.5 rounded-lg bg-muted p-[3px]';

type PreviewStage = 'connecting' | 'telemetry';
type Speed = 'fast' | 'medium' | 'slow';
type EventCleanup = { element: Element; type: string; listener: EventListener };
export type PreviewHistorySource = (uuid: string, tab: DetailTab, hours: HistoryHours, signal?: AbortSignal) => Promise<unknown>;

export interface LoaderPreviewOptions {
  bridge: DevPreviewBridge;
  globalLoader: GlobalLoader;
  stage?: HTMLElement | null;
  search?: string;
  releaseBridge?: () => void;
}

export interface LoaderPreviewController {
  readonly dock: HTMLElement;
  readonly destroy: () => void;
}

interface PreviewBuckets {
  count: number;
  starts: number[];
  ends: number[];
  columns: null;
}

function makeBuckets(startTime: number, endTime: number, count: number): PreviewBuckets {
  const step = (endTime - startTime) / count;
  return {
    count,
    starts: Array.from({ length: count }, (_, index) => Math.round(startTime + index * step)),
    ends: Array.from({ length: count }, (_, index) => Math.round(startTime + (index + 1) * step)),
    columns: null,
  };
}

export function buildPreviewDetailHistory(hours: HistoryHours): { load: unknown; ping: unknown } {
  const endTime = Date.now();
  const startTime = endTime - hours * 60 * 60 * 1_000;
  const pingDefinitions = [
    { id: 1, name: '江苏镇江电信 · CN2 GIA 骨干测试节点', base: 42, amplitude: 8, loss: 0 },
    { id: 2, name: '上海联通 · CU9929 精品网', base: 56, amplitude: 11, loss: 0 },
    { id: 3, name: '广州移动 · CMI 国际出口专线', base: 68, amplitude: 14, loss: 0.4 },
    { id: 4, name: '北京教育网 · CERNET 华北节点', base: 74, amplitude: 12, loss: 0 },
    { id: 5, name: '香港 BGP · 亚太低延迟跨境回程测试节点', base: 31, amplitude: 6, loss: 0 },
  ];
  const pingMeta = pingDefinitions.map((definition) => ({
    id: definition.id,
    name: definition.name,
    latest: { time: endTime, value: definition.base, loss: 0 },
    recordTimesOnly: false,
    avgLoss: definition.loss,
    maxLatency: definition.base + definition.amplitude + 18,
  }));
  return {
    load: {
      empty: false,
      startTime,
      endTime,
      sample: (count: number) => ({
        buckets: makeBuckets(startTime, endTime, count),
        usesCurrentRamCapacity: false,
        cpu: Array.from({ length: count }, (_, index) =>
          Number((22 + Math.sin(index * 0.28 + hours) * 9 + Math.cos(index * 0.11) * 4).toFixed(1))),
        ram: Array.from({ length: count }, (_, index) =>
          Number((44 + Math.sin(index * 0.08 + hours * 0.5) * 3.2).toFixed(1))),
        up: Array.from({ length: count }, (_, index) =>
          Number((1.1 + Math.sin(index * 0.13) * 0.24).toFixed(2))),
        down: Array.from({ length: count }, (_, index) =>
          Number((2.4 + Math.cos(index * 0.1) * 0.36).toFixed(2))),
      }),
    },
    ping: {
      startTime,
      endTime,
      series: pingMeta,
      sample: (count: number) => ({
        series: pingDefinitions.map((definition, definitionIndex) => ({
          ...pingMeta[definitionIndex],
          buckets: makeBuckets(startTime, endTime, count),
          values: Array.from({ length: count }, (_, index) => Math.round(
            definition.base + Math.sin(index * 0.26 + definitionIndex * 1.3 + hours) * definition.amplitude +
            (index % 19 === 0 ? 12 : 0),
          )),
          losses: Array.from({ length: count }, (_, index) =>
            definition.loss > 0 && index === Math.floor(count * 0.62) ? 12 : 0),
        })),
      }),
    },
  };
}

export function createPreviewNode(): NormalizedNode {
  return {
    uuid: PREVIEW_NODE_ID,
    name: 'Preview Edge · Tokyo',
    region: 'JP',
    flag: '🇯🇵',
    group: 'Preview',
    city: 'Tokyo',
    lng: 139.6917,
    lat: 35.6895,
    os: 'Linux',
    kernel: '6.12',
    virt: 'KVM',
    arch: 'arm64',
    cpu_name: 'Preview 8-Core CPU',
    cores: 8,
    physicalCores: 4,
    gpuName: '',
    public_remark: 'Dev-only loading and transition preview',
    online: true,
    hasTelemetry: true,
    updatedAt: new Date().toISOString(),
    weight: -1,
    tags: ['preview'],
    price: 'USD 12',
    billingAmount: 'USD 12',
    billingCycleDays: 30,
    autoRenewal: true,
    expiredDate: '2030-01-01',
    expireDays: 365,
    uptimeSec: 864_000,
    cpu: 31,
    ramUsed: 4.6,
    ramTotal: 8,
    diskUsed: 72,
    diskTotal: 160,
    swapUsed: 0.2,
    swapTotal: 2,
    swapUsedGB: 0.2,
    swapTotalGB: 2,
    netIn: 2.4,
    netOut: 1.1,
    trafficUsedTB: 0.46,
    trafficLimitTB: 2,
    totalUpGB: 420,
    totalDownGB: 610,
    load: 0.72,
    load5: 0.64,
    load15: 0.58,
    temp: 48,
    proc: 186,
    tcp: 42,
    udp: 9,
  };
}

function button(label: string, attribute: string, value = '', className = TAB_CLASS): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.setAttribute(attribute, value);
  return element;
}

function group(label: string, role: 'tablist' | 'group' = 'tablist'): HTMLDivElement {
  const element = document.createElement('div');
  element.className = GROUP_CLASS;
  element.dataset.slot = 'tabs-list';
  element.dataset.variant = 'default';
  element.setAttribute('role', role);
  element.setAttribute('aria-label', label);
  return element;
}

export function loaderPreviewRequested(search = window.location.search): boolean {
  return import.meta.env.DEV && new URLSearchParams(search).get('loader') === 'preview';
}

export function mountLoaderPreview(options: LoaderPreviewOptions): LoaderPreviewController | null {
  const search = options.search ?? window.location.search;
  if (!loaderPreviewRequested(search)) return null;
  const stage = options.stage ?? document.getElementById('sg-stage');
  if (!stage || stage.querySelector('#sg-loader-preview-dock')) return null;
  const { bridge, globalLoader } = options;
  const listeners: EventCleanup[] = [];
  const waits = new Map<number, (active: boolean) => void>();
  let currentStage: PreviewStage = 'connecting';
  let currentEffect = globalLoader.getEffect();
  let sequence = 0;
  let destroyed = false;

  const dock = document.createElement('div');
  dock.id = 'sg-loader-preview-dock';
  dock.setAttribute('aria-label', '全局加载与详情图表复查面板');
  dock.className = 'bg-popover fixed bottom-5 left-1/2 z-[60] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col items-center gap-2 rounded-lg p-2 text-xs';
  const effectGroup = group('扫光动效');
  effectGroup.className += ' max-w-full flex-nowrap overflow-x-auto sg-scroll-none';
  const effectButtons = EFFECTS.map(([effect, label]) => {
    const element = button(label, 'data-preview-effect', effect);
    element.setAttribute('role', 'tab');
    effectGroup.append(element);
    return element;
  });
  dock.append(effectGroup);

  const controls = document.createElement('div');
  controls.className = 'flex flex-wrap items-center justify-center gap-2';
  const stageGroup = group('加载阶段');
  const stageButtons = (['connecting', 'telemetry'] as const).map((value, index) => {
    const element = button(`阶段 ${index + 1} · ${value === 'connecting' ? '连接' : '遥测'}`, 'data-preview-stage', value);
    element.setAttribute('role', 'tab');
    stageGroup.append(element);
    return element;
  });
  const themeGroup = group('明暗主题');
  const themeButtons = (['dark', 'light'] as const).map((value) => {
    const element = button(value === 'dark' ? '暗黑' : '明亮', 'data-preview-theme', value);
    element.setAttribute('role', 'tab');
    themeGroup.append(element);
    return element;
  });
  const authButton = button('模拟登录', 'data-preview-auth', '', `${ACTION_CLASS} border-input text-muted-foreground hover:text-foreground`);
  const glassButton = button('低透明', 'data-preview-opaque', '', `${ACTION_CLASS} border-input text-muted-foreground hover:text-foreground`);
  const langButton = button('中', 'data-preview-lang', '', `${ACTION_CLASS} min-w-[36px]`);
  const speedGroup = group('模拟加载速度', 'group');
  const speedButtons = ([['fast', '极快 80ms'], ['medium', '中等 300ms'], ['slow', '较慢 1500ms']] as const).map(([value, label]) => {
    const element = button(label, 'data-preview-speed', value);
    speedGroup.append(element);
    return element;
  });
  const replayButton = button('重播入场', 'data-preview-replay', '', ACTION_CLASS);
  const detailButton = button('详情图表加载', 'data-preview-detail', '', ACTION_CLASS);
  const transitionButton = button('详情加载→完成', 'data-preview-detail-transition', '', ACTION_CLASS);
  controls.append(stageGroup, themeGroup, authButton, glassButton, langButton, speedGroup, replayButton, detailButton, transitionButton);
  dock.append(controls);
  stage.append(dock);

  const listen = (element: Element, type: string, listener: EventListener): void => {
    element.addEventListener(type, listener);
    listeners.push({ element, type, listener });
  };
  const wait = (milliseconds: number): Promise<boolean> => new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      waits.delete(timer);
      resolve(!destroyed);
    }, milliseconds);
    waits.set(timer, resolve);
  });
  const sync = (): void => {
    const state = bridge.getState();
    for (const element of effectButtons) {
      const active = element.dataset.previewEffect === currentEffect;
      element.dataset.active = String(active);
      element.setAttribute('aria-selected', String(active));
    }
    for (const element of stageButtons) {
      const active = element.dataset.previewStage === currentStage;
      element.dataset.active = String(active);
      element.setAttribute('aria-selected', String(active));
    }
    for (const element of themeButtons) {
      const active = element.dataset.previewTheme === state.theme;
      element.dataset.active = String(active);
      element.setAttribute('aria-selected', String(active));
    }
    authButton.setAttribute('aria-pressed', String(state.loggedIn));
    glassButton.setAttribute('aria-pressed', String(state.reduceTransparency));
    if (state.loggedIn) authButton.dataset.pressed = '';
    else delete authButton.dataset.pressed;
    if (state.reduceTransparency) glassButton.dataset.pressed = '';
    else delete glassButton.dataset.pressed;
    langButton.textContent = state.lang === 'zh-CN' ? '中' : 'EN';
  };
  const showLoader = (resetTimer: boolean, delayMs = 0): void => globalLoader.show({
    label: bridge.getStageLabel(currentStage), effect: currentEffect, resetTimer, delayMs,
  });
  const runSpeed = async (speed: Speed): Promise<void> => {
    const ownSequence = ++sequence;
    bridge.setEmbeddedActive(false);
    void globalLoader.hide({ immediate: true });
    currentStage = 'connecting';
    showLoader(true, LOADING_INDICATOR_DELAY_MS);
    sync();
    const timing = speed === 'fast' ? [40, 40] : speed === 'medium' ? [150, 150] : [700, 800];
    if (!await wait(timing[0] ?? 0) || ownSequence !== sequence) return;
    currentStage = 'telemetry';
    globalLoader.setLabel(bridge.getStageLabel(currentStage));
    sync();
    if (!await wait(timing[1] ?? 0) || ownSequence !== sequence) return;
    bridge.finishHomepageReveal();
    sync();
  };

  const lifetime = new AbortController();
  const history = (transition: boolean): PreviewHistorySource => async (uuid, tab, hours, request) => {
    if (uuid !== PREVIEW_NODE_ID) return null;
    const signal = request ? AbortSignal.any([request, lifetime.signal]) : lifetime.signal;
    signal.throwIfAborted();
    await new Promise<void>((resolve, reject) => {
      const cancel = () => { clearTimeout(timer); reject(signal.reason); };
      const timer = transition ? window.setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, tab === 'load' ? 650 : 1100) : undefined;
      signal.addEventListener('abort', cancel, { once: true });
    });
    return buildPreviewDetailHistory(hours)[tab];
  };
  bridge.injectVirtualNodes([createPreviewNode()]);
  const timedHistory = history(true);
  bridge.setHistoryOverride(timedHistory);
  const releasePreview = effect(() => {
    if (activeModal.value !== 'detail') bridge.setHistoryOverride(timedHistory);
    dock.style.inset = mobileAppMode.value ? '4.75rem auto auto 50%' : '';
  });
  showLoader(true);

  for (const element of effectButtons) listen(element, 'click', () => {
    currentEffect = element.dataset.previewEffect as LoadingEffect;
    bridge.setEffect(currentEffect);
    if (!globalLoader.isVisible()) showLoader(false);
    else globalLoader.setEffect(currentEffect);
    sync();
  });
  for (const element of stageButtons) listen(element, 'click', () => {
    currentStage = element.dataset.previewStage as PreviewStage;
    if (globalLoader.isVisible()) globalLoader.setLabel(bridge.getStageLabel(currentStage));
    else showLoader(true);
    sync();
  });
  for (const element of themeButtons) listen(element, 'click', () => {
    void Promise.resolve(bridge.setAppearance(element.dataset.previewTheme as ResolvedTheme)).then(sync);
  });
  listen(authButton, 'click', () => { bridge.toggleLoggedIn(); sync(); });
  listen(glassButton, 'click', () => { bridge.toggleGlass(); sync(); });
  listen(langButton, 'click', () => {
    bridge.toggleLang();
    if (globalLoader.isVisible()) globalLoader.setLabel(bridge.getStageLabel(currentStage));
    sync();
  });
  for (const element of speedButtons) listen(element, 'click', () => {
    void runSpeed(element.dataset.previewSpeed as Speed);
  });
  listen(replayButton, 'click', () => {
    sequence += 1;
    void globalLoader.hide({ immediate: true });
    currentStage = 'connecting';
    showLoader(true);
    sync();
  });
  const showDetail = (transition: boolean): void => {
    sequence += 1;
    bridge.setEmbeddedActive(false);
    void globalLoader.hide({ immediate: true });
    bridge.setHistoryOverride(transition ? timedHistory : history(false));
    if (transition) bridge.openDetailTransitionPreview();
    else bridge.openDetailLoadingPreview();
    sync();
  };
  listen(detailButton, 'click', () => showDetail(false));
  listen(transitionButton, 'click', () => showDetail(true));
  if (new URLSearchParams(search).get('demo') === 'detail' || parseInstancePath(location.pathname) === PREVIEW_NODE_ID) showDetail(true);
  sync();

  const destroy = (): void => {
    if (destroyed) return;
    destroyed = true;
    sequence += 1;
    releasePreview();
    lifetime.abort();
    for (const cleanup of listeners) cleanup.element.removeEventListener(cleanup.type, cleanup.listener);
    listeners.length = 0;
    for (const [timer, resolve] of waits) {
      window.clearTimeout(timer);
      resolve(false);
    }
    waits.clear();
    bridge.setHistoryOverride(null);
    bridge.setEmbeddedActive(false);
    void globalLoader.hide({ immediate: true });
    dock.remove();
    options.releaseBridge?.();
  };
  return { dock, destroy };
}
