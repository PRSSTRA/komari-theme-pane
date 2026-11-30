/* Dev-only interactive review dock for the pure-curtain global loader & Detail Chart preheat.
 * Activated via `?loader=preview` during `npm run dev`; tree-shaken out of production builds. */

const EFFECT_TABS = [
  { id: 'drive', label: 'Drive' },
  { id: 'blade', label: '光刃' },
  { id: 'radar', label: '探测' },
  { id: 'ripple', label: '涟漪' },
  { id: 'chart', label: '流量柱' },
  { id: 'telemetry', label: '负载波' },
];

export function mountLoaderPreview({
  globalLoader,
  getState,
  onAppearanceChange,
  onGlassChange,
  onLangChange,
  onToggleLoggedIn,
  onEffectChange,
  onTriggerWordmarkShuffle,
  onSetEmbeddedActive,
  onOpenDetailLoadingPreview,
  onOpenDetailTransitionPreview,
  getStageLabel,
}) {
  const stage = document.getElementById('sg-stage');
  if (!stage) return;

  let currentStage = 'connecting';
  let currentEffect = globalLoader.getEffect();

  globalLoader.show({
    label: getStageLabel(currentStage),
    effect: currentEffect,
    resetTimer: true,
    delayMs: 0,
  });

  const dock = document.createElement('div');
  dock.id = 'sg-loader-preview-dock';
  dock.setAttribute('aria-label', '全局加载与详情图表复查面板');
  dock.className =
    'bg-popover fixed bottom-5 left-1/2 z-[60] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col items-center gap-2 rounded-lg p-2 text-xs';

  const tabBtnCls =
    'inline-flex h-full cursor-pointer items-center justify-center rounded-sm border border-transparent px-2.5 text-xs font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';
  const actionBtnCls =
    'rounded-lg cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) border border-transparent inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap px-2.5 text-xs font-medium';

  const effectButtons = EFFECT_TABS.map(
    (item) => `<button type="button" role="tab" data-slot="tabs-trigger" data-preview-effect="${item.id}" class="${tabBtnCls}">${item.label}</button>`
  ).join('');

  dock.innerHTML = `
    <div data-slot="tabs-list" data-variant="default" role="tablist" aria-label="扫光动效" class="inline-flex h-8 max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-lg bg-muted p-[3px] sg-scroll-none">
      ${effectButtons}
    </div>

    <div class="flex flex-wrap items-center justify-center gap-2">
      <div data-slot="tabs-list" data-variant="default" role="tablist" aria-label="加载阶段" class="inline-flex h-8 items-center gap-0.5 rounded-lg bg-muted p-[3px]">
        <button type="button" role="tab" data-slot="tabs-trigger" data-preview-stage="connecting" class="${tabBtnCls}">阶段 1 · 连接</button>
        <button type="button" role="tab" data-slot="tabs-trigger" data-preview-stage="telemetry" class="${tabBtnCls}">阶段 2 · 遥测</button>
      </div>

      <div data-slot="tabs-list" data-variant="default" role="tablist" aria-label="明暗主题" class="inline-flex h-8 items-center gap-0.5 rounded-lg bg-muted p-[3px]">
        <button type="button" role="tab" data-slot="tabs-trigger" data-preview-theme="dark" class="${tabBtnCls}">暗黑</button>
        <button type="button" role="tab" data-slot="tabs-trigger" data-preview-theme="light" class="${tabBtnCls}">明亮</button>
      </div>

      <button type="button" data-slot="toggle" data-variant="outline" data-preview-auth aria-pressed="false" class="rounded-lg cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) border border-input text-muted-foreground hover:text-foreground aria-pressed:text-foreground inline-flex h-8 shrink-0 items-center whitespace-nowrap px-2.5 text-xs font-medium">模拟登录</button>

      <button type="button" data-slot="toggle" data-variant="outline" data-preview-opaque aria-pressed="false" class="rounded-lg cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) border border-input text-muted-foreground hover:text-foreground aria-pressed:text-foreground inline-flex h-8 shrink-0 items-center whitespace-nowrap px-2.5 text-xs font-medium">低透明</button>

      <button type="button" data-slot="button" data-variant="outline" data-preview-lang class="${actionBtnCls} mono-num min-w-[36px]">中</button>

      <div data-slot="tabs-list" data-variant="default" role="group" aria-label="模拟加载速度" class="inline-flex h-8 items-center gap-0.5 rounded-lg bg-muted p-[3px]">
        <button type="button" data-slot="tabs-trigger" data-preview-speed="fast" class="${tabBtnCls}">极快 80ms</button>
        <button type="button" data-slot="tabs-trigger" data-preview-speed="medium" class="${tabBtnCls}">中等 300ms</button>
        <button type="button" data-slot="tabs-trigger" data-preview-speed="slow" class="${tabBtnCls}">较慢 1500ms</button>
      </div>

      <button type="button" data-slot="button" data-variant="outline" data-preview-replay class="${actionBtnCls}">重播入场</button>

      <button type="button" data-slot="button" data-variant="outline" data-preview-detail class="${actionBtnCls}">详情图表加载</button>

      <button type="button" data-slot="button" data-variant="outline" data-preview-detail-transition class="${actionBtnCls}">详情加载→完成</button>
    </div>
  `;

  stage.appendChild(dock);

  function syncDock() {
    const s = getState();
    dock.querySelectorAll('[data-preview-effect]').forEach((btn) => {
      const active = btn.getAttribute('data-preview-effect') === currentEffect;
      btn.setAttribute('data-active', String(active));
      btn.setAttribute('aria-selected', String(active));
    });
    dock.querySelectorAll('[data-preview-stage]').forEach((btn) => {
      const active = btn.getAttribute('data-preview-stage') === currentStage;
      btn.setAttribute('data-active', String(active));
      btn.setAttribute('aria-selected', String(active));
    });
    dock.querySelectorAll('[data-preview-theme]').forEach((btn) => {
      const active = btn.getAttribute('data-preview-theme') === s.theme;
      btn.setAttribute('data-active', String(active));
      btn.setAttribute('aria-selected', String(active));
    });
    const authBtn = dock.querySelector('[data-preview-auth]');
    const isLoggedIn = Boolean(s.loggedIn);
    authBtn.setAttribute('aria-pressed', String(isLoggedIn));
    if (isLoggedIn) authBtn.setAttribute('data-pressed', '');
    else authBtn.removeAttribute('data-pressed');

    const opaqueBtn = dock.querySelector('[data-preview-opaque]');
    const isOpaque = Boolean(s.settings.reduce_transparency);
    opaqueBtn.setAttribute('aria-pressed', String(isOpaque));
    if (isOpaque) opaqueBtn.setAttribute('data-pressed', '');
    else opaqueBtn.removeAttribute('data-pressed');

    const langBtn = dock.querySelector('[data-preview-lang]');
    langBtn.textContent = s.lang === 'zh-CN' ? '中' : 'EN';
  }

  dock.querySelectorAll('[data-preview-effect]').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentEffect = btn.getAttribute('data-preview-effect');
      onEffectChange?.(currentEffect);
      if (!globalLoader.isVisible()) {
        globalLoader.show({ label: getStageLabel(currentStage), effect: currentEffect, resetTimer: false, delayMs: 0 });
      }
      syncDock();
    });
  });

  dock.querySelectorAll('[data-preview-stage]').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentStage = btn.getAttribute('data-preview-stage');
      if (!globalLoader.isVisible()) {
        globalLoader.show({ label: getStageLabel(currentStage), effect: currentEffect, resetTimer: true, delayMs: 0 });
      } else {
        globalLoader.setLabel(getStageLabel(currentStage));
      }
      syncDock();
    });
  });

  dock.querySelectorAll('[data-preview-theme]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await onAppearanceChange(btn.getAttribute('data-preview-theme'));
      syncDock();
    });
  });

  dock.querySelector('[data-preview-auth]').addEventListener('click', () => {
    onToggleLoggedIn?.();
    syncDock();
  });

  dock.querySelector('[data-preview-opaque]').addEventListener('click', () => {
    onGlassChange();
    syncDock();
  });

  dock.querySelector('[data-preview-lang]').addEventListener('click', () => {
    onLangChange();
    if (globalLoader.isVisible()) {
      globalLoader.setLabel(getStageLabel(currentStage));
    }
    syncDock();
  });

  let simSeq = 0;
  async function runSpeedSimulation(mode) {
    const seq = ++simSeq;
    onSetEmbeddedActive?.(false);
    await globalLoader.hide({ immediate: true });
    if (seq !== simSeq) return;
    await new Promise((r) => setTimeout(r, 90));
    if (seq !== simSeq) return;

    currentStage = 'connecting';
    globalLoader.show({
      label: getStageLabel('connecting'),
      effect: currentEffect,
      resetTimer: true,
    });
    syncDock();

    const timings = mode === 'fast'
      ? { connectMs: 40, telemetryMs: 40 }
      : mode === 'medium'
        ? { connectMs: 150, telemetryMs: 150 }
        : { connectMs: 700, telemetryMs: 800 };

    await new Promise((r) => setTimeout(r, timings.connectMs));
    if (seq !== simSeq) return;
    currentStage = 'telemetry';
    globalLoader.setLabel(getStageLabel('telemetry'));
    syncDock();

    await new Promise((r) => setTimeout(r, timings.telemetryMs));
    if (seq !== simSeq) return;
    await globalLoader.hide({
      onExitStart: ({ skippedCard } = {}) => {
        if (seq === simSeq) {
          onTriggerWordmarkShuffle?.({ startLeadMs: skippedCard ? 60 : 130 });
        }
      },
    });
    syncDock();
  }

  dock.querySelectorAll('[data-preview-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      void runSpeedSimulation(btn.getAttribute('data-preview-speed'));
    });
  });

  dock.querySelector('[data-preview-replay]').addEventListener('click', async () => {
    const seq = ++simSeq;
    await globalLoader.hide({ immediate: true });
    await new Promise((r) => setTimeout(r, 180));
    if (seq !== simSeq) return;
    currentStage = 'connecting';
    globalLoader.show({
      label: getStageLabel(currentStage),
      effect: currentEffect,
      resetTimer: true,
      delayMs: 0,
    });
    syncDock();
  });

  dock.querySelector('[data-preview-detail]').addEventListener('click', async () => {
    onSetEmbeddedActive?.(false);
    await globalLoader.hide({ immediate: true });
    onOpenDetailLoadingPreview?.();
    syncDock();
  });

  dock.querySelector('[data-preview-detail-transition]').addEventListener('click', async () => {
    onSetEmbeddedActive?.(false);
    await globalLoader.hide({ immediate: true });
    onOpenDetailTransitionPreview?.();
    syncDock();
  });

  if (new URLSearchParams(window.location.search).get('demo') === 'detail') {
    onSetEmbeddedActive?.(false);
    void globalLoader.hide({ immediate: true }).then(() => {
      onOpenDetailTransitionPreview?.();
      syncDock();
    });
  }

  syncDock();
}
