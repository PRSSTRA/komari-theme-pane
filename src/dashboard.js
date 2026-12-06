import escapeHtml from 'escape-html';
import morphdom from 'morphdom';
import { bindTooltips, positionMenu } from './floating.js';
import {
  bindNativeTactileControl, bindTactileControls, createNativeTactileLabel, nativeTactileLabel,
  renderTactileControl, showTactileError, tactileActivation, vibrateTap,
} from './tactile.js';
import {
  loadDashboard,
  normalizeNodes,
  watchTelemetry,
  login,
  saveThemeSettings,
  readFeaturedNodes,
  loadPingNodeIds,
  DEFAULT_REFRESH_SECONDS,
  MIN_REFRESH_SECONDS,
  MAX_REFRESH_SECONDS,
  normalizeRefreshInterval,
} from './komari.js';
import { loadNodeHistory } from './history.js';
import { liveNetworkWindowSize, sampleLiveNetworkWindow } from './live-network.js';
import { continentForRegion } from './country-continents.js';
import {
  createGlobalLoader,
  LOADING_INDICATOR_DELAY_MS,
  SWEEP_EFFECTS,
  EFFECT_META,
  normalizeEffect,
  mountLoadingEffectPreviews,
} from './loading-state.js';
import { SLAT_GRID, sgSmoothstep, drawSlatRoundRect, fillEasedVignette, computeSlatWave } from './slats.js';

const preferencesKey = 'komari-pane-preferences';
const cachedLoadingEffectKey = 'komari-pane-cached-loading-effect';
const preferences = readPreferences();

function readPreferences() {
  let stored;
  try { stored = JSON.parse(localStorage.getItem(preferencesKey)); } catch {}
  return stored && typeof stored === "object" && !Array.isArray(stored) ? stored : {};
}

function readCachedLoadingEffect() {
  try { return normalizeEffect(localStorage.getItem(cachedLoadingEffectKey)); } catch { return 'drive'; }
}

function cacheLoadingEffect(effect) {
  try { localStorage.setItem(cachedLoadingEffectKey, normalizeEffect(effect)); } catch {}
}

const defaultSiteSettings = { hero_title: 'Komari Pane', featured_nodes: [], site_notice: '', loading_effect: readCachedLoadingEffect() };
const REFRESH_PRESET_SECONDS = [1, 2, 5, 10, 0];
const defaultPreferences = {
  view: "card",
  card_density: "comfortable",
  refresh_interval: DEFAULT_REFRESH_SECONDS,
  show_summary_bar: true,
  show_event_feed: true,
  show_world_map: true,
  show_map_clock: true,
  show_solar_terminator: true,
  show_offline_first: true,
  show_total_traffic: true,
  show_tags: true,
  show_pricing: false,
  show_traffic_bar: false,
  show_load_temp: false,
  reduce_transparency: false,
  show_hero_wordmark: true,
  mobile_overview_inline: true,
};

const displayChoices = { view: ["card", "table"], card_density: ["compact", "comfortable", "roomy"] };

// Snapshot keys written before displayOverrides; never include newer preferences here.
const legacySnapshotKeys = [
  "card_density", "show_summary_bar", "show_event_feed", "show_world_map",
  "show_map_clock", "show_solar_terminator", "show_offline_first", "show_total_traffic",
  "show_tags", "show_pricing", "show_traffic_bar", "show_load_temp", "reduce_transparency",
];

function pickDisplayPreferences(settings) {
  const result = {};
  for (const key of Object.keys(defaultPreferences)) {
    if (!Object.hasOwn(settings ?? {}, key)) continue;
    const raw = settings[key];
    if (key === "refresh_interval") {
      const parsed = normalizeRefreshInterval(raw, null);
      if (parsed !== null) result[key] = parsed;
      continue;
    }
    if (displayChoices[key] ? displayChoices[key].includes(raw) : typeof raw === "boolean") {
      result[key] = raw;
    }
  }
  return result;
}

function readDisplayOverrides({ displayOverrides, settings }) {
  if (displayOverrides !== undefined) return pickDisplayPreferences(displayOverrides);
  const legacy = pickDisplayPreferences(settings);
  // The old full snapshot mixed inherited defaults with edits. Keep deviations;
  // default-valued entries have no record of whether the visitor chose them.
  if (legacySnapshotKeys.every(key => Object.hasOwn(legacy, key))) {
    for (const key of legacySnapshotKeys) {
      if (legacy[key] === defaultPreferences[key]) delete legacy[key];
    }
  }
  return legacy;
}

let displayOverrides = readDisplayOverrides(preferences);
let siteDisplayDefaults = {};
let siteMobileWordmarkDefault = false;
let telemetryCtrl = null;

function readSiteDisplayDefaults(settings) {
  return pickDisplayPreferences({
    view: { cards: "card", table: "table" }[settings.default_view],
    card_density: { compact: "compact", standard: "comfortable", roomy: "roomy" }[settings.default_density],
    refresh_interval: settings.default_refresh_interval,
    show_world_map: settings.default_show_map,
    show_summary_bar: settings.default_show_network,
    show_event_feed: settings.default_show_events,
    show_solar_terminator: settings.default_show_terminator,
    show_hero_wordmark: settings.default_show_wordmark,
    mobile_overview_inline: settings.default_mobile_overview_inline,
  });
}

function readSiteMobileWordmarkDefault(settings) {
  return typeof settings?.default_mobile_show_wordmark === "boolean"
    ? settings.default_mobile_show_wordmark
    : false;
}

function applyDisplayPreferences() {
  Object.assign(state.settings, defaultPreferences, siteDisplayDefaults, displayOverrides);
  if (!Object.hasOwn(displayOverrides, "show_hero_wordmark")) {
    state.settings.show_hero_wordmark = state.mobileAppMode
      ? siteMobileWordmarkDefault
      : (Object.hasOwn(siteDisplayDefaults, "show_hero_wordmark")
        ? siteDisplayDefaults.show_hero_wordmark
        : defaultPreferences.show_hero_wordmark);
  }
  const intervalMs = normalizeRefreshInterval(state.settings.refresh_interval, DEFAULT_REFRESH_SECONDS) * 1000;
  if (telemetryCtrl) {
    telemetryCtrl.setIntervalMs(intervalMs);
  } else if (!state.privateSite && (state.connection === "live" || state.connection === "paused")) {
    state.connection = intervalMs === 0 ? "paused" : "live";
  }
}

function setDisplayPreferences(changes) {
  Object.assign(displayOverrides, changes);
  applyDisplayPreferences();
  storePreferences({ displayOverrides });
  renderAll();
}

function setRefreshInterval(seconds) {
  const parsed = normalizeRefreshInterval(seconds, null);
  if (parsed === null) return false;
  setDisplayPreferences({ refresh_interval: parsed });
  return true;
}

function readFeaturedPingTaskOrder(value) {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return new Map(); }
  }
  const order = new Map();
  if (Array.isArray(value)) {
    for (const id of value) {
      if (Number.isSafeInteger(id) && id > 0 && !order.has(id)) order.set(id, order.size);
    }
  }
  return order;
}

// ---- 208x96 High-Res World Map Silhouette sampled directly from user's 1024x473 PNG ----
const MATRIX_COLS = 208;
const MATRIX_ROWS = 96;
const WORLD_MASK_RLE =
  "0:265;1334650:9;364566410:177;15812768fffb53acccaaccef:7;ea810:174;2853affd5578bf:17;90:176;31266ea4108ecef:17;40:49;5c836410:105;1310:11;19a9b810:8;bf:15;60:46;acfdf:6;80:103;18eff8244215b79a296950:10;3f:12;d720:40;21002abef:8;b9b898579820:5;210:71;3530:13;875efffee1037801edeffdd20:7;19f:11;8b10:19;12110:16;4fd48ef:21;e72657ffed7331020:59;4adf:5;ca8410489b796128dfbec545ae1055433eff80:7;5f:10;d710:18;49effea320:11;5229f9bf:38;a6795399630:47;9f:23;8778a76648efb6e90004efc20:5;7ef:6;e84410:19;af:9;e822518ebcf:4;bef2f:49;b6610:39;387bf:25;df:7;eda9700059bbdb0:4;4f:6;b920:5;13350:13;9fffedfffb38859fef:10;eaf:51;ebbb20:36;58df:32;eec4da0194effa010:4;3f:4;b10:7;2dfea10:11;8fffe39f:4;a27df:66;911570:34;27aef:32;e70011202104e840:6;4fffc10:9;140:11;17cfffb25f:76;e70:36;bf:6;ef:27;80:7;7fe80:11;9fe30:23;af:5;508f:67;96e2f:4;d10:36;3dffe7751268ef:21;e30:7;2efff1050:9;420:24;9f:5;e21594ef:61;df6002fc5330:37;18ba20:7;2bf:20;d10:7;bfffe7ce0:30;20:4;3969ff7015ef:59;a0:4;20004f910:37;1584230:8;35f:21;a610:4;1cf:7;10:28;3c10:4;181ed005cf:60;50:8;9ffd10:36;210:12;25f:23;e8204bf:8;60:26;164b70:4;4c041108f:60;e10:8;1bff80:51;8f:24;e14f:10;bb10:24;df16f10047fcdaeef:62;d9b210:5;1af70:51;8f:24;d1bf:11;80:24;1e82ffb15f:73;e730:6;990:50;27df:24;ef:6;c9ba8520:27;2775bf:75;a650:6;10:50;1a7f:18;edf:9;b880005ea10:26;128cf:77;4a20:56;1acf:16;b401ef:7;edf700169820:26;29f:22;df:56;4460:56;7f:18;dea688ef:7;ea410:33;cf:17;65e66f:5;c21cf:47;50610:54;2ef:19;a6d16dcf:4;b58840:34;cf:4;ecf3af:7;901845efffe10def:46;e200810:52;1df:19;e2eeaedbfff30010:31;2cc9affc6522ed16df:5;30:5;1afff708f:46;97000de80:51;8f:20;dafd9efffc50:35;3f:5;e500142bd31ef:4;41598201effe4029f:43;b0:5;4210:50;4f:29;60:37;4f:5;321058005c5bfa388f:5;df:5;b01bf:38;98fffa0:5;2d20:50;6f:27;e40:38;8f:4;a140023000804b507f:12;c008f:37;91245f50:6;a80:50;4f:27;30:39;5dffd20:4;1404b1007801ef:11;d404f:37;e87517ea0:4;1ba0:50;1f:27;10:41;6004bedcef3010:4;13024284bf:8;bdf:39;c2007f7013cff0:51;af:24;c40:41;4fbbf:7;30:6;15300051bf:49;b1001812a9d620:52;8f:21;e70:42;7ef:10;b52000520:7;ef:50;70:5;74720:54;6dcf:18;e20:42;2f:15;201fe9510203f:51;e60:5;70:56;486f:10;eaee56aea0:43;7f:16;daf:17;bdf:42;d20:62;a3f:8;e920010006b0:41;16ef:25;cacf:7;42f:43;40:62;c58f:7;50:8;6e020:39;bf:28;57f:7;d03bedf:39;0:63;182f:6;e10:8;19020:38;7f:29;d1bf:7;64017bf:4;df:32;b0:63;1805f:5;a0:11;1010:36;1ef:30;71ef:7;e5bc20:5;bf:30;e3750:62;110bf:4;40:7;277820110:35;af:31;e14f:11;e50:5;7ef:11;eef:13;eb50830:65;7f:4;70:4;7801004c820:35;1f:33;80ef:11;80:5;2e8ef:7;e413f:9;a7d210:70;af:4;b0004fa0:5;2962410:33;df:32;a08f:10;b0:9;ef:7;80005ef:6;d0040:72;2df:4;735ef50:5;2148fb2210:30;bf:32;e40bf:9;40:9;cf:6;80:5;6f:6;d1480:6;210:66;5df:6;d0:6;10:6;10:26;10:4;bf:33;d02df:6;c50:10;8f:5;80:7;eef:5;b10:7;960:68;484affb7830:37;22002ef:34;508f:5;50:12;1efff70:8;71f:6;a0:7;e60:72;8f:4;70:41;4f:36;76ffe820:14;8fff20:10;bf:6;30:6;5920:72;13ef60:41;2ef:36;7a710:16;3fff20:10;4a8f:4;80:6;1750:74;6f40:4;17e5a100010:28;8f:36;d001580:15;aff0:11;1907fff60:6;144820:72;1c80110bfebfebb750:29;8f:36;ddffe0:15;3fb0:11;47003f30:6;5414220:73;19b789f:9;d30:28;1f:40;40:16;92810:9;4d10040:7;5005590:75;115f:11;d20:28;7f:9;df:28;b0:19;a60:10;480:9;11004cc0:4;110:13;10:8;10:48;2f:12;e9950:26;4dffcdd7206f:27;20:14;10:4;210:8;410ba0:7;1bb100520:77;2f:16;70:26;1410:6;155ef:23;a0:15;30:14;5e37f40:5;3efa0:82;8f:16;e10:36;18f:22;b20:31;6d3c80:4;5dff70:5;110:74;4f:18;40:35;118f:21;a0:34;ce450019f:4;e04341420:28;20:45;df:17;b820:34;10bf:20;b0:35;3ef2001f:5;737570530:23;10:49;4f:17;e888d60:34;ef:19;d20:36;7fa000efffe16b60:4;19c0040:17;10:49;1ef:21;dba720:30;3ef:17;e20:37;1ef7005cee80bc4000620e5dfd720:4;510:58;6f:26;d20:30;2f:17;70:39;4ee0:5;1009470:6;27efffe8000180:58;4f:28;e0:30;cf:16;10:40;4520:7;410:9;1af:4;d158220:58;5f:28;10:29;6f:16;20:41;4cbbc510:14;5fffef21003420:57;df:26;d0:30;2f:16;60:44;2355251725710:6;26d819a0:4;14420:55;7f:25;e30:30;1f:16;d0:10;20:39;40150:13;19a10:4;440:11;10:43;1cf:24;90:32;ef:16;110:56;441000510:4;10:5;10:56;2f:23;b0:32;6f:17;2220070:50;3cffa000c40:26;110:40;af:22;a0:32;bf:17;20008e0:47;4c5bfff3000fd10:12;110:11;110:41;7df:20;b0:31;2f:17;8004bfb0:46;4ef:6;a104ff60:12;420:10;10:44;19f:19;90:31;1f:15;d4000cff70:45;7df:8;e7eff60:12;120:5;7400030:46;df:18;80:32;af:14;40:4;cff20:44;1ef:14;50:9;10:9;20:51;6f:18;30:32;4f:13;70:5;dfc0:5;20:37;47df:15;e30:8;270:12;20:47;4f:17;d0:34;bf:12;60:4;5ff60:40;15df:19;b0:9;540:59;5f:15;b820:34;7f:12;b0:4;8ff40:40;af:22;20:9;20:59;6f:13;d40:37;4f:11;d40:4;5fd0:41;ef:22;d10:68;4f:13;80:38;2f:10;d0:7;20:42;ef:23;50:68;6f:13;90:39;ef:9;d0:49;1f:24;20:68;4f:13;30:39;5f:9;40:49;3f:23;e0:69;2f:12;d0:41;bf:6;e40:50;1f:23;70:70;df:11;40:41;2f:6;50:51;1df:5;eb87df:11;b10:70;cf:10;a0:42;2f:4;d40:52;6fffdb50:4;1ebef:7;a10:71;cf:7;d6810:43;431310:53;6a510:8;44f:7;b0:12;110:59;cf:8;70:117;af:5;a10:12;240:59;cf:8;70:117;afffca10:13;2a20:58;8f:6;530:119;3270:15;4ee20:58;7f:4;de20:137;17a10:59;1afffe20:121;6d60:12;2b5510:61;4f:4;70:121;770:11;27d40:65;effe20:132;3af710:65;5fffd10:131;1ba40:68;8fffa0:131;10:71;3fff70:204;8ff30:205;8c60:207;bd30:205;17720:572;";

const MATRIX_GRID = new Float32Array(MATRIX_COLS * MATRIX_ROWS);
(() => {
  let outIdx = 0;
  let k = 0;
  const len = WORLD_MASK_RLE.length;
  while (k < len && outIdx < MATRIX_GRID.length) {
    const val = parseInt(WORLD_MASK_RLE[k], 16) / 15;
    if (k + 1 < len && WORLD_MASK_RLE[k + 1] === ":") {
      const semi = WORLD_MASK_RLE.indexOf(";", k + 2);
      const cnt = parseInt(WORLD_MASK_RLE.slice(k + 2, semi), 10);
      const end = Math.min(MATRIX_GRID.length, outIdx + cnt);
      MATRIX_GRID.fill(val, outIdx, end);
      outIdx = end;
      k = semi + 1;
    } else {
      MATRIX_GRID[outIdx++] = val;
      k += 1;
    }
  }
})();

function sampleWorldLand(u, v) {
  if (u < 0 || u > 1 || v < 0 || v > 1) return 0;
  const fx = u * (MATRIX_COLS - 1);
  const fy = v * (MATRIX_ROWS - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(MATRIX_COLS - 1, x0 + 1);
  const y1 = Math.min(MATRIX_ROWS - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const v00 = MATRIX_GRID[y0 * MATRIX_COLS + x0];
  const v10 = MATRIX_GRID[y0 * MATRIX_COLS + x1];
  const v01 = MATRIX_GRID[y1 * MATRIX_COLS + x0];
  const v11 = MATRIX_GRID[y1 * MATRIX_COLS + x1];
  return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

function projectNode(lng, lat) {
  const col = 0.3108 * lng * (1 - 0.11 * Math.pow(lat / 90, 2)) + 42.323;
  const row = -0.3259 * lat + 26.807;
  const xPct = Math.max(2, Math.min(98, (col / 104) * 100));
  const yPct = Math.max(4, Math.min(96, (row / 48) * 100));
  return { xPct, yPct };
}

const mediaDark = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;

function resolveAppearance(mode) {
  if (mode === "system") {
    return mediaDark && !mediaDark.matches ? "light" : "dark";
  }
  return mode;
}

const state = {
  appearance: document.documentElement.dataset.appearance ?? "dark",
  theme: "dark",      // resolved: "dark" | "light"
  lang: document.documentElement.lang,
  group: "ALL",
  search: "",
  onlyOnline: false,
  sortBy: "weight",
  sortMenuOpen: false,
  viewOptionsOpen: false,
  probeMenuOpen: false,
  drawerOpen: false,
  selectedNodeId: null,
  mapOverlapMode: preferences.mapOverlapMode === 'spread' ? 'spread' : 'cluster',
  eventFilter: "all", // "all" | "alert"
  detailTab: "load",
  detailHours: 6,
  detailPingFocus: -1,
  detailPingExpanded: false,
  loggedIn: false,
  pinnedSearch: "",
  settings: { ...defaultSiteSettings, ...defaultPreferences, ...displayOverrides },
  nodes: [],
  connection: 'connecting',
  lastSyncAt: 0,
  loading: true,
  loadingStage: 'connecting',
  privateSite: false,
  mobileAppMode: false,
  mobileTab: "nodes", // "nodes" | "overview" (used only in mobileAppMode)
  hasHero: true,
};

const globalLoader = createGlobalLoader(document.getElementById('global-loader'), {
  effect: normalizeEffect(state.settings.loading_effect),
  statusEl: document.getElementById('global-loader-status'),
  onStageLoaderChange: syncStageBackgroundInert,
});
let loaderPreviewController = null;

const I18N = {
  "zh-CN": {
    cardView: "卡片",
    tableView: "列表",
    managedTitle: "主题配置",
    onlyOnline: "仅看在线",
    all: "全部",
    mapTitle: "全球节点分布",
    mapKeyboardHelp: "方向键切换标记，回车打开。",
    sortLabel: "排序",
    networkTitle: "网络与流量",
    eventsTitle: "实时事件",
    eventsAll: "全部",
    eventsAlerts: "异常",
    eventsHealthy: "全部节点运行平稳 · 实时监听中",
    eventsEmptyAlerts: "当前无异常告警",
    totalTraffic: "累计",
    online: "在线",
    highLoad: "高载",
    offline: "离线",
    pinned: "置顶",
    quota: "月流量",
    loadTab: "负载历史",
    pingTab: "Ping 延迟",
    empty: "没有符合当前筛选条件的节点",
    sortWeight: "默认",
    sortCpu: "CPU 占用",
    sortRam: "内存占用",
    sortNet: "实时网速",
    sortTraffic: "累计流量",
  },
  "en": {
    cardView: "Cards",
    tableView: "Table",
    managedTitle: "Theme Settings",
    onlyOnline: "Online only",
    all: "All",
    mapTitle: "Global Topology",
    mapKeyboardHelp: "Arrow keys to browse markers, Enter to open.",
    sortLabel: "Sort",
    networkTitle: "Network & Traffic",
    eventsTitle: "Live Events",
    eventsAll: "All",
    eventsAlerts: "Alerts",
    eventsHealthy: "All nodes healthy · Listening",
    eventsEmptyAlerts: "No active alerts",
    totalTraffic: "Total",
    online: "Online",
    highLoad: "High Load",
    offline: "Offline",
    pinned: "Pinned",
    quota: "Quota",
    loadTab: "Load History",
    pingTab: "Ping Latency",
    empty: "No nodes match current filters",
    sortWeight: "Default",
    sortCpu: "CPU Usage",
    sortRam: "RAM Usage",
    sortNet: "Network Speed",
    sortTraffic: "Total Traffic",
  }
};

const SORT_OPTIONS = [
  {
    value: "weight",
    key: "sortWeight",
    icon: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 16 4 4 4-4"/><path d="M7 20V4"/><path d="M11 4h10"/><path d="M11 8h7"/><path d="M11 12h4"/></svg>`,
  },
  {
    value: "cpu",
    key: "sortCpu",
    icon: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/></svg>`,
  },
  {
    value: "ram",
    key: "sortRam",
    icon: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="10" rx="2"/><path d="M7 16v3m5-3v3m5-3v3M8 10v2m4-2v2m4-2v2"/></svg>`,
  },
  {
    value: "net",
    key: "sortNet",
    icon: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>`,
  },
  {
    value: "traffic",
    key: "sortTraffic",
    icon: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/><path d="m21 16-4 4-4-4"/><path d="M17 20V4"/></svg>`,
  },
];

// Crisp Rounded-Rectangle Vector Flag Registry (viewBox 24x18, curvature matches Solid Glass 25% roundness)
const FLAG_SVGS = {
  JP: `<svg viewBox="0 0 24 18"><rect width="24" height="18" fill="#f7f8fa"/><circle cx="12" cy="9" r="4.6" fill="#c82333"/></svg>`,
  HK: `<svg viewBox="0 0 24 18"><rect width="24" height="18" fill="#de2930"/><g transform="translate(12,9)" fill="#f7f8fa"><path d="M0,-0.6 C-1.4,-1.8 -1.8,-4.2 0,-5.3 C1.2,-4.4 1.3,-2.5 0.5,-0.9 Z" transform="rotate(0)"/><path d="M0,-0.6 C-1.4,-1.8 -1.8,-4.2 0,-5.3 C1.2,-4.4 1.3,-2.5 0.5,-0.9 Z" transform="rotate(72)"/><path d="M0,-0.6 C-1.4,-1.8 -1.8,-4.2 0,-5.3 C1.2,-4.4 1.3,-2.5 0.5,-0.9 Z" transform="rotate(144)"/><path d="M0,-0.6 C-1.4,-1.8 -1.8,-4.2 0,-5.3 C1.2,-4.4 1.3,-2.5 0.5,-0.9 Z" transform="rotate(216)"/><path d="M0,-0.6 C-1.4,-1.8 -1.8,-4.2 0,-5.3 C1.2,-4.4 1.3,-2.5 0.5,-0.9 Z" transform="rotate(288)"/></g></svg>`,
  SG: `<svg viewBox="0 0 24 18"><rect width="24" height="9" fill="#e03038"/><rect y="9" width="24" height="9" fill="#f7f8fa"/><circle cx="6.2" cy="4.5" r="2.8" fill="#f7f8fa"/><circle cx="7.4" cy="4.5" r="2.35" fill="#e03038"/><g fill="#f7f8fa"><circle cx="8.4" cy="3.1" r="0.6"/><circle cx="9.8" cy="4.1" r="0.6"/><circle cx="9.3" cy="5.7" r="0.6"/><circle cx="7.6" cy="5.7" r="0.6"/><circle cx="7.1" cy="4.1" r="0.6"/></g></svg>`,
  KR: `<svg viewBox="0 0 24 18"><rect width="24" height="18" fill="#f7f8fa"/><circle cx="12" cy="9" r="4.1" fill="#cd2e3a"/><path d="M7.9,9 A4.1,4.1 0 0,0 16.1,9 A2.05,2.05 0 0,0 12,9 A2.05,2.05 0 0,1 7.9,9 Z" fill="#0047a0"/><g stroke="#1b1f27" stroke-width="0.95" stroke-linecap="square"><path d="M4.2,5.8 L6.6,3.4 M5.1,6.7 L7.5,4.3 M6,7.6 L8.4,5.2"/><path d="M17.4,3.4 L19.8,5.8 M16.5,4.3 L18.9,6.7 M15.6,5.2 L18,7.6"/><path d="M4.2,12.2 L6.6,14.6 M5.1,11.3 L7.5,13.7 M6,10.4 L8.4,12.8"/><path d="M17.4,14.6 L19.8,12.2 M16.5,13.7 L18.9,11.3 M15.6,12.8 L18,10.4"/></g></svg>`,
  AU: `<svg viewBox="0 0 24 18"><rect width="24" height="18" fill="#0b2a6b"/><g><rect width="12" height="9" fill="#0a286e"/><path d="M0,0 L12,9 M12,0 L0,9" stroke="#f7f8fa" stroke-width="1.6"/><path d="M0,0 L12,9 M12,0 L0,9" stroke="#c82333" stroke-width="0.7"/><path d="M6,0 V9 M0,4.5 H12" stroke="#f7f8fa" stroke-width="2.5"/><path d="M6,0 V9 M0,4.5 H12" stroke="#c82333" stroke-width="1.3"/></g><g fill="#f7f8fa"><circle cx="6" cy="13.5" r="1.45"/><circle cx="18" cy="4.2" r="0.9"/><circle cx="15.5" cy="7.6" r="0.85"/><circle cx="20.2" cy="7.2" r="0.85"/><circle cx="18" cy="13.5" r="1.05"/><circle cx="19.3" cy="9.9" r="0.55"/></g></svg>`,
  DE: `<svg viewBox="0 0 24 18"><rect width="24" height="6" fill="#17191e"/><rect y="6" width="24" height="6" fill="#d62828"/><rect y="12" width="24" height="6" fill="#f2b705"/></svg>`,
  NL: `<svg viewBox="0 0 24 18"><rect width="24" height="6" fill="#c82834"/><rect y="6" width="24" height="6" fill="#f7f8fa"/><rect y="12" width="24" height="6" fill="#21468b"/></svg>`,
  GB: `<svg viewBox="0 0 24 18"><rect width="24" height="18" fill="#0a286e"/><path d="M0,0 L24,18 M24,0 L0,18" stroke="#f7f8fa" stroke-width="3.2"/><path d="M0,0 L24,18 M24,0 L0,18" stroke="#c82333" stroke-width="1.4"/><path d="M12,0 V18 M0,9 H24" stroke="#f7f8fa" stroke-width="5"/><path d="M12,0 V18 M0,9 H24" stroke="#c82333" stroke-width="2.8"/></svg>`,
  US: `<svg viewBox="0 0 24 18"><rect width="24" height="18" fill="#f7f8fa"/><g fill="#c82b37"><rect y="0" width="24" height="1.5"/><rect y="2.8" width="24" height="1.5"/><rect y="5.6" width="24" height="1.5"/><rect y="8.4" width="24" height="1.5"/><rect y="11.2" width="24" height="1.5"/><rect y="14" width="24" height="1.5"/><rect y="16.6" width="24" height="1.4"/></g><rect width="10.8" height="9.9" fill="#1e3a6e"/><g fill="#f7f8fa"><circle cx="2.2" cy="2.1" r="0.55"/><circle cx="4.6" cy="2.1" r="0.55"/><circle cx="7" cy="2.1" r="0.55"/><circle cx="9.2" cy="2.1" r="0.55"/><circle cx="3.4" cy="3.9" r="0.55"/><circle cx="5.8" cy="3.9" r="0.55"/><circle cx="8.1" cy="3.9" r="0.55"/><circle cx="2.2" cy="5.7" r="0.55"/><circle cx="4.6" cy="5.7" r="0.55"/><circle cx="7" cy="5.7" r="0.55"/><circle cx="9.2" cy="5.7" r="0.55"/><circle cx="3.4" cy="7.5" r="0.55"/><circle cx="5.8" cy="7.5" r="0.55"/><circle cx="8.1" cy="7.5" r="0.55"/></g></svg>`,
  CN: `<svg viewBox="0 0 24 18"><rect width="24" height="18" fill="#de2910"/><g fill="#ffde00"><polygon points="4.8,2.6 5.5,4.7 7.7,4.7 5.9,6 6.6,8.1 4.8,6.8 3,8.1 3.7,6 1.9,4.7 4.1,4.7"/><circle cx="9.2" cy="2.7" r="0.7"/><circle cx="10.4" cy="4.4" r="0.7"/><circle cx="10.4" cy="6.6" r="0.7"/><circle cx="9.2" cy="8.3" r="0.7"/></g></svg>`,
  TW: `<svg viewBox="0 0 24 18"><rect width="24" height="18" fill="#fe2b1e"/><rect width="12" height="9" fill="#002299"/><circle cx="6" cy="4.5" r="2.2" fill="#f7f8fa"/></svg>`,
  FR: `<svg viewBox="0 0 24 18"><rect width="8" height="18" fill="#1d3c8e"/><rect x="8" width="8" height="18" fill="#f7f8fa"/><rect x="16" width="8" height="18" fill="#d92b36"/></svg>`,
  CA: `<svg viewBox="0 0 24 18"><rect width="6" height="18" fill="#d8262e"/><rect x="6" width="12" height="18" fill="#f7f8fa"/><rect x="18" width="6" height="18" fill="#d8262e"/><path d="M12,4.2 L13.1,7 L15.4,6.4 L14.4,8.7 L16,9.7 L13.5,10.5 L13.8,12 L12.4,11.6 L12.4,14 L11.6,14 L11.6,11.6 L10.2,12 L10.5,10.5 L8,9.7 L9.6,8.7 L8.6,6.4 L10.9,7 Z" fill="#d8262e"/></svg>`,
  RU: `<svg viewBox="0 0 24 18"><path fill="#f7f8fa" d="M0 0h24v6H0z"/><path fill="#2455a6" d="M0 6h24v6H0z"/><path fill="#ce2939" d="M0 12h24v6H0z"/></svg>`,
  FI: `<svg viewBox="0 0 24 18"><path fill="#f7f8fa" d="M0 0h24v18H0z"/><path fill="#174480" d="M7 0h4v18H7zM0 7h24v4H0z"/></svg>`,
  CH: `<svg viewBox="0 0 24 18"><path fill="#d62828" d="M0 0h24v18H0z"/><path fill="#f7f8fa" d="M10.4 3.8h3.2v3.6h3.6v3.2h-3.6v3.6h-3.2v-3.6H6.8V7.4h3.6z"/></svg>`,
  PL: `<svg viewBox="0 0 24 18"><path fill="#f7f8fa" d="M0 0h24v9H0z"/><path fill="#dc2440" d="M0 9h24v9H0z"/></svg>`,
  SE: `<svg viewBox="0 0 24 18"><path fill="#17689b" d="M0 0h24v18H0z"/><path fill="#f5ca31" d="M7 0h3.5v18H7zM0 7.25h24v3.5H0z"/></svg>`,
  NO: `<svg viewBox="0 0 24 18"><path fill="#bd2938" d="M0 0h24v18H0z"/><path fill="#f7f8fa" d="M6 0h6v18H6zM0 6h24v6H0z"/><path fill="#17365f" d="M7.5 0h3v18h-3zM0 7.5h24v3H0z"/></svg>`,
  IT: `<svg viewBox="0 0 24 18"><path fill="#168852" d="M0 0h8v18H0z"/><path fill="#f7f8fa" d="M8 0h8v18H8z"/><path fill="#ce2b37" d="M16 0h8v18h-8z"/></svg>`,
  ES: `<svg viewBox="0 0 24 18"><path fill="#bf2335" d="M0 0h24v18H0z"/><path fill="#f5bd2e" d="M0 4.5h24v9H0z"/><path fill="#a62539" d="M5.1 7.3h4.6v3.3c0 1.1-1.1 1.7-2.3 2-1.2-.3-2.3-.9-2.3-2zM5.8 6.8l.2-1 .8.5.6-.7.6.7.8-.5.2 1z"/><path fill="#f7f8fa" d="M7.4 7.7h1.8v1.6H7.4zm-1.8 1.6h1.8v1.8H5.6z"/><path stroke="#a62539" stroke-width=".65" d="M4.3 8v3.2m6.2-3.2v3.2"/></svg>`,
  IE: `<svg viewBox="0 0 24 18"><path fill="#17966b" d="M0 0h8v18H0z"/><path fill="#f7f8fa" d="M8 0h8v18H8z"/><path fill="#ef8949" d="M16 0h8v18h-8z"/></svg>`,
  LU: `<svg viewBox="0 0 24 18"><path fill="#e63848" d="M0 0h24v6H0z"/><path fill="#f7f8fa" d="M0 6h24v6H0z"/><path fill="#36a9dc" d="M0 12h24v6H0z"/></svg>`,
  AT: `<svg viewBox="0 0 24 18"><path fill="#df263c" d="M0 0h24v18H0z"/><path fill="#f7f8fa" d="M0 6h24v6H0z"/></svg>`,
  IN: `<svg viewBox="0 0 24 18"><path fill="#ef963c" d="M0 0h24v6H0z"/><path fill="#f7f8fa" d="M0 6h24v6H0z"/><path fill="#178443" d="M0 12h24v6H0z"/><g fill="none" stroke="#202f78"><circle cx="12" cy="9" r="2.1" stroke-width=".45"/><path d="M10 9h4m-2-2v4m-1.4-3.4 2.8 2.8m0-2.8-2.8 2.8" stroke-width=".3"/></g></svg>`,
  VN: `<svg viewBox="0 0 24 18"><path fill="#da2635" d="M0 0h24v18H0z"/><path fill="#ffda42" d="m12 3.5 1.25 3.85h4.05l-3.28 2.38 1.25 3.85L12 11.2l-3.27 2.38 1.25-3.85L6.7 7.35h4.05z"/></svg>`,
  MY: `<svg viewBox="0 0 24 18"><path fill="#f7f8fa" d="M0 0h24v18H0z"/><path stroke="#cc2938" stroke-width="1.286" d="M0 .643h24M0 3.214h24M0 5.786h24M0 8.357h24M0 10.929h24M0 13.5h24M0 16.071h24"/><path fill="#172b68" d="M0 0h13v10.286H0z"/><path fill="#ffcf36" d="M7.5 2.3a3.3 3.3 0 1 0 0 5.7 3 3 0 0 1 0-5.7zM9 2.55l.4 1.55 1.34-1-.52 1.58 1.62-.19-1.25 1.04 1.54.62-1.61.34.91 1.37L10 7.18l.12 1.58L9 7.56l-1.12 1.2L8 7.18l-1.43.68.91-1.37-1.61-.34 1.54-.62-1.25-1.04 1.62.19-.52-1.58 1.34 1z" transform="translate(.15 -.35)"/></svg>`,
  TH: `<svg viewBox="0 0 24 18"><path fill="#bd2b3c" d="M0 0h24v18H0z"/><path fill="#f7f8fa" d="M0 3h24v12H0z"/><path fill="#29264e" d="M0 6h24v6H0z"/></svg>`,
  ID: `<svg viewBox="0 0 24 18"><path fill="#dc2935" d="M0 0h24v9H0z"/><path fill="#f7f8fa" d="M0 9h24v9H0z"/></svg>`,
  BR: `<svg viewBox="0 0 24 18"><path fill="#19874e" d="M0 0h24v18H0z"/><path fill="#f8ce37" d="M12 2.6 22 9l-10 6.4L2 9z"/><circle cx="12" cy="9" r="4" fill="#223a82"/><path fill="#f7f8fa" d="M8.2 7.9c2.7-.4 5.5.6 7.6 2.3l-.42 1c-2.03-1.72-4.6-2.6-7.34-2.24zM10 10h.6v.6H10zm2.1.9h.55v.55h-.55z"/></svg>`,
  TR: `<svg viewBox="0 0 24 18"><path fill="#df2735" d="M0 0h24v18H0z"/><circle cx="9.3" cy="9" r="4.65" fill="#f7f8fa"/><circle cx="10.6" cy="9" r="3.72" fill="#df2735"/><path fill="#f7f8fa" d="m17.35 6.55-.16 1.8 1.66.71-1.77.4-.17 1.8-.93-1.55-1.76.4 1.2-1.36-.93-1.56 1.67.71z"/></svg>`,
  AE: `<svg viewBox="0 0 24 18"><path fill="#16804d" d="M0 0h24v6H0z"/><path fill="#f7f8fa" d="M0 6h24v6H0z"/><path fill="#17191e" d="M0 12h24v6H0z"/><path fill="#d72d39" d="M0 0h6.5v18H0z"/></svg>`,
  MO: `<svg viewBox="0 0 24 18"><path fill="#137c69" d="M0 0h24v18H0z"/><path fill="#f4d343" d="m12 2.5.3 1h1.05l-.85.6.32 1-.82-.62-.82.62.32-1-.85-.6h1.05z"/><g fill="#f4d343"><circle cx="7.3" cy="6.4" r=".62"/><circle cx="9.3" cy="4.8" r=".62"/><circle cx="14.7" cy="4.8" r=".62"/><circle cx="16.7" cy="6.4" r=".62"/></g><path fill="#f7f8fa" d="M12 6c1.25 1.3 1.55 2.7.7 4.15 1-1.5 2.4-2.25 4.2-2.25-.4 2.35-2.4 3.8-4.9 4.1-2.5-.3-4.5-1.75-4.9-4.1 1.8 0 3.2.75 4.2 2.25C10.45 8.7 10.75 7.3 12 6zM7.2 12.5h9.6l-.7.7H7.9zm1.4 1.3h6.8l-1.2.7H9.8zM10.6 15h2.8l-1.4.55z"/></svg>`,
};

function renderFlagBadge(region, size = "md") {
  const code = String(region || "").trim().toUpperCase();
  const svg = FLAG_SVGS[code];
  if (svg) {
    return `<span class="sg-flag sg-flag-${size}" aria-label="${code}" title="${code}">${svg}</span>`;
  }
  const fallbackLabel = code || (state.lang === "zh-CN" ? "未设置地区" : "Region unset");
  return `<span class="sg-flag sg-flag-${size}" style="background: var(--muted); color: var(--muted-foreground);" aria-label="${fallbackLabel}" title="${fallbackLabel}"><svg viewBox="0 0 24 18" class="h-full w-full"><g transform="translate(3,0) scale(0.75)" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7.5"/><path d="M4.5 12h15"/><path d="M12 4.5a11.5 11.5 0 0 1 3 7.5 11.5 11.5 0 0 1-3 7.5 11.5 11.5 0 0 1-3-7.5 11.5 11.5 0 0 1 3-7.5z"/></g></svg></span>`;
}

const CITY_EN_MAP = {
  "东京": "Tokyo",
  "香港": "Hong Kong",
  "新加坡": "Singapore",
  "首尔": "Seoul",
  "悉尼": "Sydney",
  "法兰克福": "Frankfurt",
  "阿姆斯特丹": "Amsterdam",
  "伦敦": "London",
  "洛杉矶": "Los Angeles",
  "圣何塞": "San Jose",
  "纽约": "New York",
};

function formatCityName(city) {
  if (state.lang === "en" && Object.hasOwn(CITY_EN_MAP, city)) return CITY_EN_MAP[city];
  return city;
}

function formatPriceLabel(price) {
  const s = String(price || "");
  if (state.lang !== "en") return s;
  if (s === "免费") return "Free";
  return s.replace("/月", "/mo").replace("/年", "/yr").replace("/季", "/qtr");
}

function t(key) { return I18N[state.lang][key] || key; }

function formatUptime(sec) {
  if (!sec) return "—";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  return d > 0 ? `${d}d ${h}h` : `${h}h`;
}

const capacityNumber = new Intl.NumberFormat("en", { maximumFractionDigits: 1, useGrouping: false });

function formatCapacity(value) {
  return capacityNumber.format(value);
}

function formatRateParts(mbps) {
  if (!Number.isFinite(mbps) || mbps <= 0) return { value: "0", unit: "B/s", text: "0 B/s" };
  const bps = mbps * 1024 * 1024;
  if (bps < 1024) {
    const v = String(Math.round(bps));
    return { value: v, unit: "B/s", text: `${v} B/s` };
  }
  if (bps < 1024 * 1024) {
    const kb = bps / 1024;
    const v = kb >= 100 ? kb.toFixed(0) : kb.toFixed(1);
    return { value: v, unit: "KB/s", text: `${v} KB/s` };
  }
  if (bps < 1024 * 1024 * 1024) {
    const mb = bps / (1024 * 1024);
    const v = mb >= 100 ? mb.toFixed(0) : mb.toFixed(1);
    return { value: v, unit: "MB/s", text: `${v} MB/s` };
  }
  const gb = bps / (1024 * 1024 * 1024);
  const v = gb >= 100 ? gb.toFixed(0) : gb.toFixed(2);
  return { value: v, unit: "GB/s", text: `${v} GB/s` };
}

function formatRate(mbps) {
  return formatRateParts(mbps).text;
}

function formatTrafficPartsGB(gb) {
  if (!Number.isFinite(gb) || gb <= 0) return { value: "0", unit: "B", text: "0 B" };
  if (gb < 1 / (1024 * 1024)) {
    const v = String(Math.round(gb * 1024 * 1024 * 1024));
    return { value: v, unit: "B", text: `${v} B` };
  }
  if (gb < 1 / 1024) {
    const kb = gb * 1024 * 1024;
    const v = kb >= 100 ? kb.toFixed(0) : kb.toFixed(1);
    return { value: v, unit: "KB", text: `${v} KB` };
  }
  if (gb < 1) {
    const mb = gb * 1024;
    const v = mb >= 100 ? mb.toFixed(0) : mb.toFixed(1);
    return { value: v, unit: "MB", text: `${v} MB` };
  }
  if (gb < 1024) {
    const v = gb >= 100 ? gb.toFixed(0) : gb.toFixed(1);
    return { value: v, unit: "GB", text: `${v} GB` };
  }
  const tb = gb / 1024;
  if (tb < 1024) {
    const v = tb >= 100 ? tb.toFixed(0) : tb.toFixed(2);
    return { value: v, unit: "TB", text: `${v} TB` };
  }
  const pb = tb / 1024;
  const v = pb >= 100 ? pb.toFixed(0) : pb.toFixed(2);
  return { value: v, unit: "PB", text: `${v} PB` };
}

function formatTrafficGB(gb) {
  return formatTrafficPartsGB(gb).text;
}

function toneColor(pct) {
  if (pct >= 88) return "var(--sg-danger)";
  if (pct >= 70) return "var(--sg-warn)";
  return "var(--sg-ink-fill)";
}

function nodeStatusColor(n) {
  if (!n.online) return "var(--sg-danger)";
  if (n.cpu >= 88) return "var(--sg-warn)";
  return "var(--sg-success)";
}

const CONTINENT_ORDER = ["亚洲", "欧洲", "北美洲", "南美洲", "澳洲", "非洲"];
const CONTINENT_EN = {
  "亚洲": "Asia",
  "欧洲": "Europe",
  "北美洲": "North America",
  "南美洲": "South America",
  "澳洲": "Oceania",
  "非洲": "Africa",
};
const CONTINENT_ALIAS = {
  "亚太": "亚洲",
  "北美": "北美洲",
  "南美": "南美洲",
  "大洋洲": "澳洲",
  "大洋": "澳洲",
  "Asia": "亚洲",
  "Europe": "欧洲",
  "North America": "北美洲",
  "South America": "南美洲",
  "Oceania": "澳洲",
  "Australia": "澳洲",
  "Africa": "非洲",
};

const UNGROUPED_KEY = "__UNGROUPED__";

function groupKey(name) {
  if (Object.hasOwn(CONTINENT_ALIAS, name)) return CONTINENT_ALIAS[name];
  return CONTINENT_ORDER.includes(name) ? name : `custom:${name}`;
}

function formatGroupLabel(group) {
  if (group === "ALL") return t("all");
  if (group === UNGROUPED_KEY) return state.lang === "en" ? "Ungrouped" : "未分组";
  if (state.lang === "en" && Object.hasOwn(CONTINENT_EN, group)) return CONTINENT_EN[group];
  return group.startsWith("custom:") ? group.slice(7) : group;
}

function getNodeGroupKeys(node) {
  const keys = [];
  const continent = continentForRegion(node?.region);
  if (continent) keys.push(continent);
  const name = node.group.trim();
  if (name) {
    const key = groupKey(name);
    if (key !== continent) keys.push(key);
  }
  return keys.length ? keys : [UNGROUPED_KEY];
}

function formatNodeGroupsLabel(node) {
  return getNodeGroupKeys(node).map(formatGroupLabel).join(" / ");
}

const PIN_BADGE_ICON_SVG = `<svg class="h-2.5 w-2.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;
const PIN_BTN_ICON_SVG = `<svg class="sg-pin-icon h-3 w-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;

function isNodeFeatured(node) {
  return Array.isArray(state.settings.featured_nodes) && state.settings.featured_nodes.includes(node.uuid);
}

const NODE_TAG_BASE_CLASS = "glass-chosen inline-flex h-[22px] items-center rounded-sm [--radius:var(--radius-control)] px-1.5 text-[10.5px] whitespace-nowrap";
const NODE_BADGE_CLASS = `km-node-badge ${NODE_TAG_BASE_CLASS} shrink-0 gap-1`;
const TABS_TRIGGER_BASE_CLASS = "inline-flex h-full cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-transparent whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)";

function renderTag(text) {
  return `<span data-slot="tag" class="${NODE_TAG_BASE_CLASS} text-muted-foreground">${escapeHtml(text)}</span>`;
}

function renderNodeBadge(content, { classes = "", tone = "text-muted-foreground", buttonAttrs } = {}) {
  const attrs = `data-slot="tag" class="${NODE_BADGE_CLASS}${tone ? ` ${tone}` : ""}${classes ? ` ${classes}` : ""}"`;
  return buttonAttrs
    ? renderTactileControl(`<button type="button" data-tactile="tap" ${attrs} ${buttonAttrs}>${content}</button>`)
    : `<span ${attrs}>${content}</span>`;
}

function renderSegmentedTabs({
  id = "",
  role = "group",
  ariaLabel = "",
  ariaLabelledBy = "",
  listClass = "inline-flex h-8",
  attr,
  options,
  selected,
  titleTabs = false,
  fullWidth = false,
  triggerClass = "",
} = {}) {
  const textClass = titleTabs ? "text-[13px] font-semibold tracking-[-0.01em]" : "text-xs font-medium";
  const itemClass = `${TABS_TRIGGER_BASE_CLASS} ${textClass}${fullWidth ? " flex-1 px-2" : " px-2.5"}${triggerClass ? ` ${triggerClass}` : ""}`;
  const listAttrs = [
    id ? `id="${id}"` : "",
    `data-slot="tabs-list"`,
    `data-variant="default"`,
    role ? `role="${role}"` : "",
    ariaLabel ? `aria-label="${ariaLabel}"` : "",
    ariaLabelledBy ? `aria-labelledby="${ariaLabelledBy}"` : "",
    `class="${listClass} items-center gap-0.5 rounded-lg bg-muted p-[3px]"`,
  ].filter(Boolean).join(" ");

  return `
    <div ${listAttrs}>
      ${options.map(([value, text, iconSvg = ""]) => {
        const hasSelected = selected !== undefined;
        const active = hasSelected && value === selected;
        const stateAttrs = hasSelected ? ` data-active="${active}" aria-pressed="${active}"` : "";
        return `<button type="button" data-slot="tabs-trigger" ${attr}="${value}"${stateAttrs} class="${itemClass}">${iconSvg}<span>${text}</span></button>`;
      }).join("")}
    </div>`;
}

function renderDetailWellCard({ title, iconSvg, metaHtml = "", shellClass = "", bodyClass = "", bodyHtml }) {
  return `
      <div class="sg-spec-shell bg-card flex flex-col overflow-hidden rounded-lg${shellClass ? ` ${shellClass}` : ""}">
        <div class="sg-detail-header px-4 pt-3.5 pb-2.5">
          <h2 class="sg-detail-title h-8">${iconSvg}<span>${title}</span></h2>
          ${metaHtml}
        </div>
        <div class="flex flex-1 flex-col px-1.5 pb-1.5">
          <div class="sg-spec-body ${bodyClass}">${bodyHtml}</div>
        </div>
      </div>
    `;
}

function renderPinnedBadge(nodeUuid, interactive = false) {
  const content = `${PIN_BADGE_ICON_SVG}<span>${t("pinned")}</span>`;
  if (interactive && state.loggedIn && nodeUuid) {
    const tip = state.lang === "zh-CN" ? "点击取消置顶" : "Click to unpin";
    return renderNodeBadge(content, {
      classes: "sg-pin-badge-btn",
      buttonAttrs: `data-unpin-node="${escapeHtml(nodeUuid)}" title="${tip}" aria-label="${tip}"`,
    });
  }
  return renderNodeBadge(content);
}

function getFilteredNodes() {
  const q = state.search.trim().toLowerCase();
  return state.nodes
    .filter((n) => {
      if (state.onlyOnline && !n.online) return false;
      if (state.group === "ALL" && !q) return true;
      const groupKeys = getNodeGroupKeys(n);
      if (state.group !== "ALL" && !groupKeys.includes(state.group)) return false;
      if (q) {
        const groupSearch = groupKeys.map(g => formatGroupLabel(g)).join(" ");
        const hay = `${n.name} ${n.region} ${n.group} ${groupSearch} ${n.cpu_name} ${n.os} ${n.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (state.sortBy === "weight") {
        const aPin = isNodeFeatured(a);
        const bPin = isNodeFeatured(b);
        if (aPin !== bPin) return aPin ? -1 : 1;
        if (state.settings.show_offline_first && a.online !== b.online) return a.online ? 1 : -1;
        return a.weight - b.weight;
      }
      if (state.settings.show_offline_first && a.online !== b.online) return a.online ? 1 : -1;
      if (state.sortBy === "cpu") return b.cpu - a.cpu;
      if (state.sortBy === "ram") return (b.ramUsed / b.ramTotal) - (a.ramUsed / a.ramTotal);
      if (state.sortBy === "net") return (b.netIn + b.netOut) - (a.netIn + a.netOut);
      if (state.sortBy === "traffic") return (b.totalUpGB + b.totalDownGB) - (a.totalUpGB + a.totalDownGB);
      return 0;
    });
}

// ---- React Bits Pattern Waves World Map Renderer (with in-component server squares) ----
// Exact parameters from user URL:
// pattern=square, spacing=5, speed=0, shine=0.75, scale=3, direction=0, contrast=1,
// cursorStrength=0.5, cursorSize=60, intro=false, fade=bottom, fadeSize=0.45,
// interactive=false, wave=ripple (with silk preset defaults: markSize=0.95, depth=0.95, light=0)
const PW_CFG = {
  pattern: "square",
  wave: "ripple",
  spacing: 5,
  markSize: 0.95,
  depth: 0.95,
  light: 0,
  shine: 0.75,
  scale: 3,
  direction: 0,
  contrast: 1,
  fade: "bottom",
  fadeSize: 0.45,
  speed: 0,
  intro: false,
  interactive: false,
  cursorStrength: 0.5,
  cursorSize: 60,
};

const PW_SPIRAL_OFFSETS = [
  [0, 0], [1, 0], [0, 1], [1, 1],
  [-1, 0], [0, -1], [-1, 1], [1, -1],
  [-1, -1], [2, 0], [0, 2], [-2, 0], [0, -2],
];

function pwClamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function pwSmoothstep(e0, e1, x) {
  const t = pwClamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// 1:1 port of PatternWaves.tsx GLSL uvec3 scramble() + 3D gradientNoise()
function pwScramble3(ix, iy, iz) {
  let x = (Math.imul((ix + 4096) | 0, 1664525) + 1013904223) >>> 0;
  let y = (Math.imul((iy + 4096) | 0, 1664525) + 1013904223) >>> 0;
  let z = (Math.imul((iz + 4096) | 0, 1664525) + 1013904223) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0;
  y = (y + Math.imul(z, x)) >>> 0;
  z = (z + Math.imul(x, y)) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  y = (y ^ (y >>> 16)) >>> 0;
  z = (z ^ (z >>> 16)) >>> 0;
  x = (x + Math.imul(y, z)) >>> 0;
  y = (y + Math.imul(z, x)) >>> 0;
  z = (z + Math.imul(x, y)) >>> 0;
  return [
    (x & 65535) / 32767.5 - 1.0,
    (y & 65535) / 32767.5 - 1.0,
    (z & 65535) / 32767.5 - 1.0,
  ];
}

function pwDotLattice(ix, iy, iz, fx, fy, fz) {
  const g = pwScramble3(ix, iy, iz);
  return g[0] * fx + g[1] * fy + g[2] * fz;
}

function pwGradientNoise(px, py, pz) {
  const ix = Math.floor(px);
  const iy = Math.floor(py);
  const iz = Math.floor(pz);
  const fx = px - ix;
  const fy = py - iy;
  const fz = pz - iz;
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);

  const n000 = pwDotLattice(ix, iy, iz, fx, fy, fz);
  const n100 = pwDotLattice(ix + 1, iy, iz, fx - 1, fy, fz);
  const n010 = pwDotLattice(ix, iy + 1, iz, fx, fy - 1, fz);
  const n110 = pwDotLattice(ix + 1, iy + 1, iz, fx - 1, fy - 1, fz);
  const n001 = pwDotLattice(ix, iy, iz + 1, fx, fy, fz - 1);
  const n101 = pwDotLattice(ix + 1, iy, iz + 1, fx - 1, fy, fz - 1);
  const n011 = pwDotLattice(ix, iy + 1, iz + 1, fx, fy - 1, fz - 1);
  const n111 = pwDotLattice(ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1);

  const nx00 = n000 + (n100 - n000) * ux;
  const nx10 = n010 + (n110 - n010) * ux;
  const nx01 = n001 + (n101 - n001) * ux;
  const nx11 = n011 + (n111 - n011) * ux;
  const nxy0 = nx00 + (nx10 - nx00) * uy;
  const nxy1 = nx01 + (nx11 - nx01) * uy;
  return nxy0 + (nxy1 - nxy0) * uz;
}

function drawRoundedSquare(ctx, cx, cy, extent, r) {
  const x = cx - extent;
  const y = cy - extent;
  const size = extent * 2;
  const cr = Math.min(r, extent);
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, size, size, cr);
  } else {
    ctx.moveTo(x + cr, y);
    ctx.lineTo(x + size - cr, y);
    ctx.quadraticCurveTo(x + size, y, x + size, y + cr);
    ctx.lineTo(x + size, y + size - cr);
    ctx.quadraticCurveTo(x + size, y + size, x + size - cr, y + size);
    ctx.lineTo(x + cr, y + size);
    ctx.quadraticCurveTo(x, y + size, x, y + size - cr);
    ctx.lineTo(x, y + cr);
    ctx.quadraticCurveTo(x, y, x + cr, y);
    ctx.closePath();
  }
  ctx.fill();
}

function nodeStatusRgb(n, isLight) {
  if (!n.online) return isLight ? [217, 107, 99] : [218, 114, 105];   // --sg-danger
  if (n.cpu >= 88) return isLight ? [212, 154, 82] : [219, 165, 89]; // --sg-warn
  return isLight ? [86, 168, 121] : [99, 186, 137];                  // --sg-success
}

function sortNodesBySeverity(nodes) {
  return [...nodes].sort((a, b) => {
    const ra = !a.online ? 0 : a.cpu >= 88 ? 1 : 2;
    const rb = !b.online ? 0 : b.cpu >= 88 ? 1 : 2;
    if (ra !== rb) return ra - rb;
    return b.cpu - a.cpu;
  });
}

// Real-time Solar Terminator (晨昏线) astronomy helper
function getSolarSubpoint(nowMs) {
  const d = new Date(nowMs);
  const startOfYear = Date.UTC(d.getUTCFullYear(), 0, 0);
  const doy = (nowMs - startOfYear) / 86400000;
  const declRad = ((-23.44 * Math.PI) / 180) * Math.cos((2 * Math.PI * (doy + 10)) / 365);
  const utcHours = d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
  const subsolarLngDeg = (((12 - utcHours) * 15 + 540) % 360) - 180;
  return {
    declRad,
    subsolarLngRad: (subsolarLngDeg * Math.PI) / 180,
  };
}

function renderMapClock(nowMs) {
  const date = new Date(nowMs);
  const pad2 = (n) => String(n).padStart(2, "0");
  const minutesEast = -date.getTimezoneOffset();
  const hours = Math.floor(Math.abs(minutesEast) / 60);
  const minutes = Math.abs(minutesEast) % 60;
  const offset = minutesEast === 0 ? "UTC"
    : `UTC${minutesEast < 0 ? "-" : "+"}${hours}${minutes ? `:${pad2(minutes)}` : ""}`;
  const label = document.getElementById("map-clock-offset");
  if (label.textContent !== offset) label.textContent = offset;
  document.getElementById("map-clock-time").textContent =
    `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

// Static Pattern Waves + Solar Terminator field cache (refreshes cleanly on resize, theme change, or UTC minute tick)
const pwCache = {
  key: "",
  width: 0,
  height: 0,
  mapX: 0,
  mapY: 0,
  mapW: 0,
  mapH: 0,
  cols: 0,
  rows: 0,
  originX: 0,
  originY: 0,
  pitch: PW_CFG.spacing,
  land: null,
  dayFactor: null,
  sunDome: null,
  termGlow: null,
  emphasis: null,
  fade: null,
  lift: null,
  serverHitList: [],
};

function ensurePatternWavesField(width, height, isLight, showTerminator) {
  const minuteBucket = showTerminator ? Math.floor(Date.now() / 60000) : 0;
  const key = `${Math.round(width)}x${Math.round(height)}:${isLight ? "L" : "D"}:${showTerminator ? "T" : "F"}:${minuteBucket}`;
  if (pwCache.key === key && pwCache.land) return pwCache;

  // Contain-fit the 1024:473 world silhouette inside the full-width viewport so continents never distort on wide 1-panel layouts
  const mapAspect = 1024 / 473;
  const viewAspect = width / Math.max(1, height);
  let mapW = width;
  let mapH = height;
  let mapX = 0;
  let mapY = 0;
  if (viewAspect > mapAspect) {
    mapH = height;
    mapW = height * mapAspect;
    mapX = (width - mapW) * 0.5;
  } else {
    mapW = width;
    mapH = width / mapAspect;
    mapY = (height - mapH) * 0.5;
  }

  const pitch = PW_CFG.spacing;
  const cols = Math.ceil(width / pitch) + 1;
  const rows = Math.ceil(height / pitch) + 1;
  const originX = Math.floor((width - cols * pitch) * 0.5);
  const originY = Math.floor((height - rows * pitch) * 0.5);
  const count = cols * rows;

  const land = new Float32Array(count);
  const sinAltGrid = new Float32Array(count);
  const dayFactor = new Float32Array(count);
  const sunDome = new Float32Array(count);
  const termGlow = new Float32Array(count);
  const emphasis = new Float32Array(count);
  const fade = new Float32Array(count);
  const lift = new Float32Array(count);

  const { declRad, subsolarLngRad } = getSolarSubpoint(Date.now());
  const sinDecl = Math.sin(declRad);
  const cosDecl = Math.cos(declRad);
  const uUnit = 520 * PW_CFG.scale;

  // Pass 1: sample 208x96 world map mask, bottom fade, and astronomical solar elevation sin(alpha)
  for (let r = 0; r < rows; r++) {
    const cy = originY + (r + 0.5) * pitch;
    const cyGL = height - cy;
    const fVal = pwSmoothstep(0, PW_CFG.fadeSize, cyGL / height);
    const vNorm = (cy - mapY) / mapH;
    const latDeg = pwClamp((26.807 - vNorm * 48) / 0.3259, -85, 85);
    const latRad = (latDeg * Math.PI) / 180;
    const sinLat = Math.sin(latRad);
    const cosLat = Math.cos(latRad);
    const cosFactor = 1 - 0.11 * Math.pow(latDeg / 90, 2);
    const rowBase = r * cols;

    for (let c = 0; c < cols; c++) {
      const cx = originX + (c + 0.5) * pitch;
      const uNorm = (cx - mapX) / mapW;
      const idx = rowBase + c;
      land[idx] = sampleWorldLand(uNorm, vNorm);
      fade[idx] = fVal;

      const noiseVal = pwGradientNoise(((cx - 0.5 * width) / uUnit) * 2.4, ((cyGL - 0.5 * height) / uUnit) * 2.4, 0);
      if (showTerminator) {
        const lngDeg = (uNorm * 104 - 42.323) / (0.3108 * cosFactor);
        const lngRad = (lngDeg * Math.PI) / 180;
        const rawSinAlt = sinLat * sinDecl + cosLat * cosDecl * Math.cos(lngRad - subsolarLngRad);
        // Subtle Pattern Waves 3D gradient noise micro-texture so the terminator feels organically woven into the grid
        sinAltGrid[idx] = rawSinAlt + noiseVal * 0.008;
      } else {
        // Terminator disabled: gentle organic silk modulation across the static world dot-matrix
        dayFactor[idx] = 0.5 + noiseVal * 0.18;
        sunDome[idx] = 0;
        termGlow[idx] = 0;
        emphasis[idx] = 0;
        lift[idx] = pwClamp(noiseVal * 0.08 * PW_CFG.depth, -0.14, 0.14);
      }
    }
  }

  // Pass 2: screen-space SDF normalization (sinAlt / |grad sinAlt|) for a uniformly crisp Pattern Waves terminator highlight
  if (showTerminator) {
    const shineScale = pwClamp(PW_CFG.shine / 0.75, 0.2, 2.0);
    const coreWidth = isLight ? 0.95 : 1.0;
    const haloWidth = isLight ? 2.1 : 2.5;
    const haloStrength = isLight ? 0.22 : 0.24;
    for (let r = 0; r < rows; r++) {
      const rUp = r > 0 ? r - 1 : 0;
      const rDn = r < rows - 1 ? r + 1 : rows - 1;
      const rowBase = r * cols;
      for (let c = 0; c < cols; c++) {
        const cLt = c > 0 ? c - 1 : 0;
        const cRt = c < cols - 1 ? c + 1 : cols - 1;
        const idx = rowBase + c;
        const s = sinAltGrid[idx];
        const dsx = (sinAltGrid[rowBase + cRt] - sinAltGrid[rowBase + cLt]) * (c > 0 && c < cols - 1 ? 0.5 : 1.0);
        const dsy = (sinAltGrid[rDn * cols + c] - sinAltGrid[rUp * cols + c]) * (r > 0 && r < rows - 1 ? 0.5 : 1.0);
        const gradMag = Math.max(Math.hypot(dsx, dsy), 0.0045);
        const dCells = s / gradMag;

        // Keep the day/night transition independent of the narrow specular ribbon.
        const dayF = pwSmoothstep(-2.4, 3.4, dCells);
        const dome = Math.pow(pwClamp(s, 0, 1), 0.85);
        const coreGlow = Math.exp(-Math.pow(dCells / coreWidth, 2));
        const haloGlow = Math.exp(-Math.pow(dCells / haloWidth, 2)) * haloStrength;
        const tGlow = pwClamp((coreGlow + haloGlow) * shineScale, 0, 1);

        dayFactor[idx] = dayF;
        sunDome[idx] = dome;
        termGlow[idx] = tGlow;
        emphasis[idx] = pwClamp(coreGlow * (isLight ? 1.25 : 1.15) * shineScale, 0, 1);
        // Subtle Pattern Waves vertical lift along the sunlit dome and terminator crest
        lift[idx] = pwClamp((tGlow * 0.24 + (dayF - 0.5) * 0.14) * PW_CFG.depth, -0.38, 0.38);
      }
    }
  }

  pwCache.key = key;
  pwCache.width = width;
  pwCache.height = height;
  pwCache.mapX = mapX;
  pwCache.mapY = mapY;
  pwCache.mapW = mapW;
  pwCache.mapH = mapH;
  pwCache.cols = cols;
  pwCache.rows = rows;
  pwCache.originX = originX;
  pwCache.originY = originY;
  pwCache.pitch = pitch;
  pwCache.land = land;
  pwCache.dayFactor = dayFactor;
  pwCache.sunDome = sunDome;
  pwCache.termGlow = termGlow;
  pwCache.emphasis = emphasis;
  pwCache.fade = fade;
  pwCache.lift = lift;
  return pwCache;
}

const mapCanvas = document.getElementById("world-map-canvas");
const mapViewport = document.getElementById("map-viewport");
const mapTooltip = document.getElementById("map-tooltip");
const mapKeyboardTarget = document.getElementById("map-keyboard-target");
const mapKeyboardLabel = document.getElementById("map-keyboard-label");
let mapKeyboardNodeId = null;
let mapKeyboardIndex = 0;
const mapTooltipMarkup = document.createElement("div");
const mapTip = {
  selection: null,
  pointer: null,
  hoverAnchor: null,
  hoverTimer: 0,
  pointerOverTip: false,
};

function buildMapClusters(filteredIds) {
  const projected = state.nodes
    .filter((n) => Number.isFinite(n.lng) && Number.isFinite(n.lat))
    .map((n) => {
      const pos = projectNode(n.lng, n.lat);
      return { node: n, xPct: pos.xPct, yPct: pos.yPct, active: filteredIds.has(n.uuid) };
    });

  if (state.mapOverlapMode === "cluster") {
    const clusters = [];
    for (const item of projected) {
      let hit = null;
      for (const c of clusters) {
        const dx = item.xPct - c.xPct;
        const dy = (item.yPct - c.yPct) / 2.165;
        if (Math.hypot(dx, dy) < 1.8) {
          hit = c;
          break;
        }
      }
      if (hit) {
        hit.nodes.push(item.node);
        hit.active = hit.active || item.active;
        hit.xPct = hit.nodes.reduce((s, nd) => s + projectNode(nd.lng, nd.lat).xPct, 0) / hit.nodes.length;
        hit.yPct = hit.nodes.reduce((s, nd) => s + projectNode(nd.lng, nd.lat).yPct, 0) / hit.nodes.length;
      } else {
        clusters.push({
          key: `c-${item.node.uuid}`,
          xPct: item.xPct,
          yPct: item.yPct,
          nodes: [item.node],
          active: item.active,
        });
      }
    }
    return clusters;
  }

  if (state.mapOverlapMode === "spread") {
    const byCoord = new Map();
    for (const item of projected) {
      const coordKey = `${item.xPct.toFixed(1)},${item.yPct.toFixed(1)}`;
      if (!byCoord.has(coordKey)) byCoord.set(coordKey, []);
      byCoord.get(coordKey).push(item);
    }
    const out = [];
    for (const group of byCoord.values()) {
      const count = group.length;
      group.forEach((item, idx) => {
        let xPct = item.xPct;
        let yPct = item.yPct;
        if (count > 1) {
          const angle = (idx / count) * Math.PI * 2 - Math.PI / 2;
          const rx = count <= 2 ? 0.9 : 1.15;
          const ry = rx * 2.165;
          xPct += Math.cos(angle) * rx;
          yPct += Math.sin(angle) * ry;
        }
        out.push({
          key: `s-${item.node.uuid}`,
          xPct,
          yPct,
          nodes: [item.node],
          active: item.active,
        });
      });
    }
    return out;
  }

  return projected.map((item) => ({
    key: `r-${item.node.uuid}`,
    xPct: item.xPct,
    yPct: item.yPct,
    nodes: [item.node],
    active: item.active,
  }));
}

function syncMapKeyboardTarget(clusters) {
  const focused = document.activeElement === mapKeyboardTarget;
  const index = clusters.findIndex(cluster => cluster.nodes.some(node => node.uuid === mapKeyboardNodeId));
  mapKeyboardIndex = Math.max(0, index);
  const cluster = clusters[mapKeyboardIndex];
  if (cluster && index < 0) mapKeyboardNodeId = cluster.nodes[0].uuid;
  const hidden = !cluster && !focused;
  if (mapKeyboardTarget.hidden !== hidden) mapKeyboardTarget.hidden = hidden;
  const tabIndex = cluster ? 0 : -1;
  if (mapKeyboardTarget.tabIndex !== tabIndex) {
    mapKeyboardTarget.tabIndex = tabIndex;
    mapKeyboardTarget.setAttribute("aria-disabled", String(!cluster));
  }
  const node = cluster?.nodes[0];
  const name = cluster?.nodes.length > 1
    ? bilingual(`${node.name} 等 ${cluster.nodes.length} 个节点`, `${cluster.nodes.length} nearby nodes including ${node.name}`)
    : node?.name;
  const label = cluster ? `${mapKeyboardIndex + 1}/${clusters.length} · ${name}` : bilingual("无地图节点", "No map nodes");
  if (mapKeyboardLabel.textContent !== label) mapKeyboardLabel.textContent = label;
  return focused && mapKeyboardTarget.matches(":focus-visible") ? cluster : null;
}

function renderMapMarkers() {
  const canvas = mapCanvas;
  const rect = state.settings.show_world_map && mapViewport.getBoundingClientRect();
  if (!rect || rect.width < 10 || rect.height < 10) {
    pwCache.serverHitList = [];
    syncMapKeyboardTarget([]);
    closeMapTooltip();
    return;
  }

  const isLight = state.theme === "light";
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(rect.width * dpr);
  const targetH = Math.round(rect.height * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, rect.width, rect.height);

  const showTerminator = Boolean(state.settings.show_solar_terminator);
  const field = ensurePatternWavesField(rect.width, rect.height, isLight, showTerminator);
  const { cols, rows, originX, originY, pitch, mapX, mapY, mapW, mapH, land, dayFactor, sunDome, termGlow, emphasis, fade, lift } = field;

  // Refresh cluster assignments and map each server/cluster onto snapped Pattern Waves grid cells
  const filteredIds = new Set(getFilteredNodes().map((n) => n.uuid));
  const clusters = buildMapClusters(filteredIds);

  const serverCellMap = new Map();
  const occupied = new Set();
  const hitList = [];

  for (const cluster of clusters) {
    const sortedNodes = sortNodesBySeverity(cluster.nodes);
    const baseCol = pwClamp(Math.round((((cluster.xPct / 100) * mapW + mapX) - originX) / pitch - 0.5), 1, cols - 2);
    const baseRow = pwClamp(Math.round((((cluster.yPct / 100) * mapH + mapY) - originY) / pitch - 0.5), 1, rows - 2);
    const wantCount = state.mapOverlapMode === "cluster" ? Math.min(sortedNodes.length, 4) : 1;
    const assignedCells = [];

    for (let i = 0; i < wantCount; i++) {
      let chosenCol = baseCol;
      let chosenRow = baseRow;
      if (state.mapOverlapMode !== "raw") {
        for (const [dc, dr] of PW_SPIRAL_OFFSETS) {
          const nc = pwClamp(baseCol + dc, 1, cols - 2);
          const nr = pwClamp(baseRow + dr, 1, rows - 2);
          const k = nr * cols + nc;
          if (!occupied.has(k)) {
            chosenCol = nc;
            chosenRow = nr;
            occupied.add(k);
            break;
          }
        }
      }
      const cellIdx = chosenRow * cols + chosenCol;
      const nodeForCell = sortedNodes[i] || sortedNodes[0];
      const cx = originX + (chosenCol + 0.5) * pitch;
      const cy = originY + (chosenRow + 0.5) * pitch - lift[cellIdx] * pitch;
      const cellEntry = {
        col: chosenCol,
        row: chosenRow,
        cellIdx,
        cx,
        cy,
        node: nodeForCell,
        cluster,
        rgb: nodeStatusRgb(nodeForCell, isLight),
        active: cluster.active,
      };
      serverCellMap.set(cellIdx, cellEntry);
      assignedCells.push(cellEntry);
    }

    const avgX = assignedCells.reduce((s, c) => s + c.cx, 0) / assignedCells.length;
    const avgY = assignedCells.reduce((s, c) => s + c.cy, 0) / assignedCells.length;
    cluster._cxPct = (avgX / rect.width) * 100;
    cluster._cyPct = (avgY / rect.height) * 100;
    hitList.push({ cluster, cells: assignedCells, cx: avgX, cy: avgY });
  }
  pwCache.serverHitList = hitList;
  const selectedClusters = refreshMapSelection(clusters);
  const keyboardCluster = syncMapKeyboardTarget(clusters);

  // Base map square palette calibrated to the Zinc (hue 286) glass preset
  const dayBaseRgb = isLight ? [102, 102, 116] : [192, 192, 206];
  const nightBaseRgb = isLight ? [62, 62, 74] : [192, 192, 206];
  const flatBaseRgb = isLight ? [68, 68, 82] : [192, 192, 206];
  const accentRgb = isLight ? [34, 34, 44] : [236, 236, 246];
  const oceanRgb = isLight ? [72, 72, 86] : [196, 196, 210];
  const span = pitch * PW_CFG.markSize;

  for (let r = 0; r < rows; r++) {
    const baseY = originY + (r + 0.5) * pitch;
    const rowBase = r * cols;
    for (let c = 0; c < cols; c++) {
      const idx = rowBase + c;
      const cx = originX + (c + 0.5) * pitch;
      const cy = baseY - lift[idx] * pitch;

      // In-component Server Square: exact same grid cell, lift, and rounded-square geometry
      const srv = serverCellMap.get(idx);
      if (srv) {
        const emph = emphasis[idx];
        const highlighted = srv.cluster === keyboardCluster || selectedClusters?.includes(srv.cluster);
        const boost = highlighted ? 0.22 : 0.0;
        // In light mode keep semantic green/amber/red pure even directly on the deep-ink terminator
        const mixT = Math.min(1, (isLight ? 0 : emph * 0.08) + boost);
        const target = isLight ? [24, 28, 34] : [255, 255, 255];
        const cr = Math.round(srv.rgb[0] + (target[0] - srv.rgb[0]) * mixT);
        const cg = Math.round(srv.rgb[1] + (target[1] - srv.rgb[1]) * mixT);
        const cb = Math.round(srv.rgb[2] + (target[2] - srv.rgb[2]) * mixT);
        const extent = 0.5 * span * (highlighted ? 1.05 : 1.0);
        const alpha = srv.active ? 1.0 : 0.24;

        ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
        drawRoundedSquare(ctx, cx, cy, extent, extent * 0.3);
        continue;
      }

      const cov = land[idx];
      const dayF = dayFactor[idx];
      const dome = sunDome[idx];
      const tGlow = termGlow[idx];
      const emph = emphasis[idx];
      const fVal = fade[idx];

      if (cov > 0.06) {
        if (!showTerminator) {
          // Terminator disabled: clean uniform Pattern Waves world dot-matrix
          const rawLvl = (isLight ? 0.42 : 0.44) + (dayF - 0.5) * 0.14;
          const lvl = pwClamp(cov * rawLvl, 0, 0.88);
          const area = Math.max(Math.sqrt(lvl), 0.18);
          const extent = 0.5 * span * area;
          const landFade = (isLight ? 0.44 : 0.32) + (isLight ? 0.56 : 0.68) * fVal;
          const alpha = landFade * (isLight ? 0.50 : 0.46);
          if (alpha < 0.015) continue;
          ctx.fillStyle = `rgba(${flatBaseRgb[0]},${flatBaseRgb[1]},${flatBaseRgb[2]},${alpha.toFixed(3)})`;
          drawRoundedSquare(ctx, cx, cy, extent, extent * 0.3);
        } else if (isLight) {
          // Light mode: balanced 3-tier contrast — airy sunlit day -> cool slate night -> refined graphite terminator crest
          const nightF = 1 - dayF;
          const rawLvl = 0.25 + nightF * 0.26 + tGlow * 0.44;
          const lvl = pwClamp(cov * rawLvl, 0, 0.88);
          const area = Math.max(Math.sqrt(lvl), 0.20);
          const extent = 0.5 * span * area;
          const landFade = 0.48 + 0.52 * fVal;
          const alpha = landFade * pwClamp(0.35 + nightF * 0.20 + tGlow * 0.30, 0, 0.76);
          if (alpha < 0.015) continue;

          const baseR = dayBaseRgb[0] + (nightBaseRgb[0] - dayBaseRgb[0]) * nightF;
          const baseG = dayBaseRgb[1] + (nightBaseRgb[1] - dayBaseRgb[1]) * nightF;
          const baseB = dayBaseRgb[2] + (nightBaseRgb[2] - dayBaseRgb[2]) * nightF;
          const tintT = pwClamp(emph * 0.78, 0, 1);
          const cr = Math.round(baseR + (accentRgb[0] - baseR) * tintT);
          const cg = Math.round(baseG + (accentRgb[1] - baseG) * tintT);
          const cb = Math.round(baseB + (accentRgb[2] - baseB) * tintT);

          ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
          drawRoundedSquare(ctx, cx, cy, extent, extent * 0.3);
        } else {
          // Dark mode: gentler Day vs Night contrast & luminous silver Solar Terminator crest
          const rawLvl = 0.28 + dayF * 0.23 + dome * 0.06 + tGlow * 0.34;
          const lvl = pwClamp(cov * rawLvl, 0, 0.88);
          const area = Math.max(Math.sqrt(lvl), 0.18);
          const extent = 0.5 * span * area;
          const landFade = 0.30 + 0.70 * fVal;
          const alpha = landFade * pwClamp(0.28 + dayF * 0.20 + dome * 0.05 + tGlow * 0.26, 0, 0.76);
          if (alpha < 0.015) continue;

          const tintT = pwClamp(emph * 0.68, 0, 1);
          const cr = Math.round(dayBaseRgb[0] + (accentRgb[0] - dayBaseRgb[0]) * tintT);
          const cg = Math.round(dayBaseRgb[1] + (accentRgb[1] - dayBaseRgb[1]) * tintT);
          const cb = Math.round(dayBaseRgb[2] + (accentRgb[2] - dayBaseRgb[2]) * tintT);

          ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
          drawRoundedSquare(ctx, cx, cy, extent, extent * 0.3);
        }
      } else {
        // Subtle Pattern Waves ocean micro-squares (plus continuous twilight arc when terminator is enabled)
        const oceanFade = 0.14 + 0.86 * fVal;
        if (!showTerminator) {
          const extent = 0.5 * span * 0.22;
          const alpha = oceanFade * (isLight ? 0.08 : 0.095);
          if (alpha < 0.008) continue;
          ctx.fillStyle = `rgba(${oceanRgb[0]},${oceanRgb[1]},${oceanRgb[2]},${alpha.toFixed(3)})`;
          drawRoundedSquare(ctx, cx, cy, extent, extent * 0.3);
        } else if (isLight) {
          const nightF = 1 - dayF;
          const area = 0.20 + nightF * 0.07 + tGlow * 0.25;
          const extent = 0.5 * span * area;
          const alpha = oceanFade * pwClamp(0.065 + nightF * 0.055 + tGlow * 0.24, 0, 0.36);
          if (alpha < 0.008) continue;

          const tintT = pwClamp(emph * 0.72, 0, 1);
          const cr = Math.round(oceanRgb[0] + (accentRgb[0] - oceanRgb[0]) * tintT);
          const cg = Math.round(oceanRgb[1] + (accentRgb[1] - oceanRgb[1]) * tintT);
          const cb = Math.round(oceanRgb[2] + (accentRgb[2] - oceanRgb[2]) * tintT);

          ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
          drawRoundedSquare(ctx, cx, cy, extent, extent * 0.3);
        } else {
          const area = 0.22 + dayF * 0.07 + tGlow * 0.19;
          const extent = 0.5 * span * area;
          const alpha = oceanFade * (0.085 + dayF * 0.045 + tGlow * 0.16);
          if (alpha < 0.008) continue;

          const tintT = pwClamp(emph * 0.65, 0, 1);
          const cr = Math.round(oceanRgb[0] + (accentRgb[0] - oceanRgb[0]) * tintT);
          const cg = Math.round(oceanRgb[1] + (accentRgb[1] - oceanRgb[1]) * tintT);
          const cb = Math.round(oceanRgb[2] + (accentRgb[2] - oceanRgb[2]) * tintT);

          ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
          drawRoundedSquare(ctx, cx, cy, extent, extent * 0.3);
        }
      }
    }
  }

  // Draw the same cell-aligned ring for pointer selection and keyboard focus.
  if (selectedClusters || keyboardCluster) {
    for (const hit of hitList) {
      if (hit.cluster !== keyboardCluster && !selectedClusters?.includes(hit.cluster)) continue;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      const half = 0.5 * span;
      for (const cell of hit.cells) {
        if (cell.cx - half < minX) minX = cell.cx - half;
        if (cell.cx + half > maxX) maxX = cell.cx + half;
        if (cell.cy - half < minY) minY = cell.cy - half;
        if (cell.cy + half > maxY) maxY = cell.cy + half;
      }
      const pad = 2.2;
      ctx.save();
      ctx.strokeStyle = isLight ? "rgba(24, 27, 36, 0.55)" : "rgba(255, 255, 255, 0.65)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      if (ctx.roundRect) {
        ctx.roundRect(minX - pad, minY - pad, (maxX - minX) + pad * 2, (maxY - minY) + pad * 2, 2.5);
      } else {
        ctx.rect(minX - pad, minY - pad, (maxX - minX) + pad * 2, (maxY - minY) + pad * 2);
      }
      ctx.stroke();
      ctx.restore();
    }
  }
  if (mapTip.selection) positionMapTooltip(mapTip.selection);
}

const TOUCH_MAP_HIT_RADIUS = 24;

function hitTestMapCluster(localX, localY) {
  let best = null;
  let bestDist = 12; // generous 12px hit radius around each snapped 5px server square
  for (const item of pwCache.serverHitList) {
    for (const cell of item.cells) {
      const d = Math.hypot(localX - cell.cx, localY - cell.cy);
      if (d < bestDist) {
        bestDist = d;
        best = item.cluster;
      }
    }
  }
  return best;
}

function hitTestMapTouch(localX, localY) {
  const matched = [];
  for (const item of pwCache.serverHitList) {
    let minDist = Infinity;
    for (const cell of item.cells) {
      const d = Math.hypot(localX - cell.cx, localY - cell.cy);
      if (d < TOUCH_MAP_HIT_RADIUS && d < minDist) {
        minDist = d;
      }
    }
    if (minDist < TOUCH_MAP_HIT_RADIUS) {
      matched.push({ cluster: item.cluster, dist: minDist });
    }
  }
  return matched.length ? matched.sort((a, b) => a.dist - b.dist).map(item => item.cluster) : null;
}

function clearMapHoverTimer() {
  if (!mapTip.hoverTimer) return;
  clearTimeout(mapTip.hoverTimer);
  mapTip.hoverTimer = 0;
}

function closeMapTooltip(focusTarget) {
  if (!mapTip.selection) return false;
  if (!focusTarget && mapTooltip.contains(document.activeElement)) {
    focusTarget = mapTip.selection.keyboard ? mapKeyboardTarget : mapCanvas;
  }
  clearMapHoverTimer();
  mapTip.selection = null;
  mapTip.hoverAnchor = null;
  mapTip.pointer = null;
  mapTip.pointerOverTip = false;
  mapKeyboardTarget.setAttribute("aria-expanded", "false");
  focusTarget?.focus({ preventScroll: true });
  mapTooltip.classList.add("hidden");
  mapTooltip.replaceChildren();
  return true;
}

function refreshMapSelection(clusters) {
  const selection = mapTip.selection;
  if (!selection) return null;
  const current = [];
  // Keep the closest matched mark first, falling back to the next surviving mark.
  for (const previous of selection.clusters) {
    const match = clusters.find(cluster => cluster.key === previous.key)
      ?? clusters.find(cluster => cluster.nodes.some(node => previous.nodes.some(old => old.uuid === node.uuid)));
    if (match && !current.includes(match)) current.push(match);
  }
  if (!current.length) {
    closeMapTooltip();
    return null;
  }
  selection.clusters = current;
  // A live list shrinking to one server must still offer its surviving choice.
  selection.interactive ||= current.length > 1 || current[0].nodes.length > 1;
  return current;
}

function openMapDetail(uuid, invoker) {
  // Native dialog remembers the active element; the iOS sheet uses the explicit invoker.
  if (closeMapTooltip(invoker)) renderMapMarkers();
  else invoker.focus({ preventScroll: true });
  openDetailRoute(uuid, invoker);
}

function initWorldMapInteractions() {
  const canvas = mapCanvas;
  const tooltip = mapTooltip;
  const label = createNativeTactileLabel();
  const surface = label ?? canvas;
  const hapticSwitch = label?.firstElementChild;
  if (label) {
    label.className = "absolute inset-0 block";
    canvas.before(label);
    label.prepend(canvas);
  }
  let pointerDown = null;
  let focusRaf = 0;
  const redrawFocus = () => {
    if (!focusRaf) focusRaf = requestAnimationFrame(() => {
      focusRaf = 0;
      renderMapMarkers();
    });
  };
  mapKeyboardTarget.addEventListener("focus", redrawFocus);
  mapKeyboardTarget.addEventListener("blur", redrawFocus);
  mapKeyboardTarget.addEventListener("keydown", (e) => {
    const hits = pwCache.serverHitList;
    if (!hits.length) return;
    const last = hits.length - 1;
    let index;
    switch (e.key) {
      case "ArrowLeft":
      case "ArrowUp": index = Math.max(0, mapKeyboardIndex - 1); break;
      case "ArrowRight":
      case "ArrowDown": index = Math.min(last, mapKeyboardIndex + 1); break;
      case "Home": index = 0; break;
      case "End": index = last; break;
      default: return;
    }
    e.preventDefault();
    if (index === mapKeyboardIndex) return;
    if (mapTip.selection?.keyboard) closeMapTooltip();
    mapKeyboardNodeId = hits[index].cluster.nodes[0].uuid;
    renderMapMarkers();
  });
  mapKeyboardTarget.addEventListener("click", () => {
    const cluster = pwCache.serverHitList[mapKeyboardIndex]?.cluster;
    if (!cluster) return;
    const same = mapTip.selection?.clusters.length === 1 && mapTip.selection.clusters[0].key === cluster.key;
    if (!same) closeMapTooltip();
    clearMapHoverTimer();
    mapTip.selection = { clusters: [cluster], pinned: true, interactive: true, touchMode: false, keyboard: true };
    mapKeyboardTarget.setAttribute("aria-expanded", "true");
    renderMapMarkers();
    tooltip.querySelector("[data-pick-node]")?.focus({ preventScroll: true });
  });

  const pointInTri = (px, py, ax, ay, bx, by, cx, cy) => {
    const v0x = cx - ax, v0y = cy - ay;
    const v1x = bx - ax, v1y = by - ay;
    const v2x = px - ax, v2y = py - ay;
    const dot00 = v0x * v0x + v0y * v0y;
    const dot01 = v0x * v1x + v0y * v1y;
    const dot02 = v0x * v2x + v0y * v2y;
    const dot11 = v1x * v1x + v1y * v1y;
    const dot12 = v1x * v2x + v1y * v2y;
    const denom = dot00 * dot11 - dot01 * dot01;
    if (Math.abs(denom) < 1e-6) return false;
    const inv = 1 / denom;
    const u = (dot11 * dot02 - dot01 * dot12) * inv;
    const v = (dot00 * dot12 - dot01 * dot02) * inv;
    return u >= 0 && v >= 0 && u + v <= 1;
  };

  const isInSafeCorridor = (px, py) => {
    const hoverAnchor = mapTip.hoverAnchor;
    if (!hoverAnchor || tooltip.classList.contains("hidden")) return false;
    const r = tooltip.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    const pad = 10;
    const x1 = r.left - pad, y1 = r.top - pad, x2 = r.right + pad, y2 = r.bottom + pad;
    if (px >= x1 && px <= x2 && py >= y1 && py <= y2) return true;
    return (
      pointInTri(px, py, hoverAnchor.x, hoverAnchor.y, x1, y1, x2, y2) ||
      pointInTri(px, py, hoverAnchor.x, hoverAnchor.y, x2, y1, x1, y2)
    );
  };

  const hoverRetained = () => mapTip.pointerOverTip || tooltip.contains(document.activeElement);

  const pointerHit = ({ x, y }) => {
    const rect = canvas.getBoundingClientRect();
    return hitTestMapCluster(x - rect.left, y - rect.top);
  };

  const showHover = (hit, pointer) => {
    closeMapTooltip();
    mapTip.pointer = pointer;
    mapTip.hoverAnchor = pointer;
    mapTip.selection = { clusters: [hit], interactive: hit.nodes.length > 1, pinned: false, touchMode: false };
    renderMapMarkers();
  };

  const scheduleHoverEnd = (delay, candidateKey) => {
    if (!mapTip.selection || mapTip.selection.pinned || mapTip.pointerOverTip) return;
    clearMapHoverTimer();
    mapTip.hoverTimer = setTimeout(() => {
      mapTip.hoverTimer = 0;
      if (hoverRetained()) return;
      const pointer = mapTip.pointer;
      const hit = pointer && document.elementFromPoint(pointer.x, pointer.y) === canvas
        ? pointerHit(pointer)
        : null;
      if (hit && hit.key === mapTip.selection.clusters[0].key) return;
      if (hit && hit.key === candidateKey) showHover(hit, pointer);
      else if (closeMapTooltip()) renderMapMarkers();
    }, delay);
  };

  tooltip.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "touch") return;
    mapTip.pointerOverTip = true;
    mapTip.pointer = null;
    clearMapHoverTimer();
  });

  tooltip.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "touch") return;
    mapTip.pointerOverTip = false;
    scheduleHoverEnd(140);
  });

  tooltip.addEventListener("focusin", clearMapHoverTimer);
  tooltip.addEventListener("focusout", (e) => {
    if (!tooltip.contains(e.relatedTarget)) {
      scheduleHoverEnd(140, mapTip.pointer ? pointerHit(mapTip.pointer)?.key : undefined);
    }
  });

  tooltip.addEventListener("click", (e) => {
    const button = e.target.closest("[data-pick-node]");
    if (!button || !mapTip.selection?.interactive) return;
    e.stopPropagation();
    openMapDetail(button.dataset.pickNode, mapTip.selection.keyboard ? mapKeyboardTarget : canvas);
  });

  document.addEventListener("click", (e) => {
    if (mapTip.selection?.pinned && !mapKeyboardTarget.contains(e.target) && !surface.contains(e.target) && !tooltip.contains(e.target)) {
      closeMapTooltip();
      renderMapMarkers();
    }
  }, { capture: true });

  canvas.addEventListener("pointerdown", (e) => {
    if (e.isTrusted) pointerDown = { id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY };
  });
  canvas.addEventListener("pointerup", (e) => {
    if (e.isTrusted && pointerDown?.id === e.pointerId) pointerDown.released = true;
  });
  canvas.addEventListener("pointercancel", (e) => {
    if (pointerDown?.id === e.pointerId) pointerDown = null;
  });

  canvas.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") {
      if (pointerDown?.id === e.pointerId && !pointerDown.dragged
        && Math.hypot(e.clientX - pointerDown.x, e.clientY - pointerDown.y) > 8) {
        pointerDown.dragged = true;
      }
      return;
    }
    const pointer = { x: e.clientX, y: e.clientY };
    const hit = pointerHit(pointer);
    canvas.style.cursor = hit ? "pointer" : "default";
    mapTip.pointer = pointer;
    mapTip.pointerOverTip = false;
    const current = mapTip.selection;
    if (current?.pinned || hoverRetained()) return;

    if (hit && hit.key === current?.clusters[0].key) {
      clearMapHoverTimer();
      mapTip.hoverAnchor = pointer;
      return;
    }

    // Give the cursor time to cross other dots on the way to the interactive tip.
    if (current?.interactive && isInSafeCorridor(pointer.x, pointer.y)) {
      scheduleHoverEnd(300, hit?.key);
    } else if (hit) {
      showHover(hit, pointer);
    } else if (current?.interactive) {
      scheduleHoverEnd(180);
    } else if (closeMapTooltip()) {
      renderMapMarkers();
    }
  });

  canvas.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "touch") return;
    canvas.style.cursor = "default";
    mapTip.pointer = null;
    if (mapTip.selection?.pinned || hoverRetained()) return;
    if (mapTip.selection?.interactive) scheduleHoverEnd(260);
    else if (closeMapTooltip()) renderMapMarkers();
  });

  surface.addEventListener("click", (e) => {
    if (!canvas.contains(e.target)) {
      if (e.target === hapticSwitch) e.stopPropagation();
      else e.preventDefault();
      return;
    }
    const down = pointerDown;
    pointerDown = null;
    if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) {
      if (hapticSwitch) e.preventDefault();
      return;
    }

    const pointerType = down?.type || e.pointerType;
    const touchMode = pointerType === "touch" || (!pointerType && (state.mobileAppMode || window.matchMedia?.("(pointer: coarse)")?.matches));
    const rect = canvas.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const hit = touchMode ? hitTestMapTouch(localX, localY) : hitTestMapCluster(localX, localY);
    const tactileTap = hit && e.isTrusted && down?.type === "touch" && down.released && !down.dragged
      && (e.pointerType === "touch" ? e.pointerId === down.id : e.detail > 0);
    if (hapticSwitch && !tactileTap) e.preventDefault();

    if (!hit) {
      if (closeMapTooltip()) renderMapMarkers();
      return;
    }
    e.stopPropagation();

    if (tactileTap) vibrateTap(10);
    if (!touchMode && hit.nodes.length === 1) {
      openMapDetail(hit.nodes[0].uuid, canvas);
      return;
    }

    const clusters = touchMode ? hit : [hit];
    const previous = mapTip.selection;
    const same = previous?.clusters.length === clusters.length
      && clusters.every(cluster => previous.clusters.some(old => old.key === cluster.key));
    clearMapHoverTimer();
    if (same && previous.pinned) {
      closeMapTooltip();
    } else {
      if (!same) closeMapTooltip();
      mapTip.selection = { clusters, pinned: true, interactive: true, touchMode };
    }
    renderMapMarkers();
  });
}

function preserveMapTooltipScroll(scroller, rows, focused) {
  const scrollTop = scroller.scrollTop;
  if (!scrollTop && (!focused || scroller.scrollHeight <= scroller.clientHeight)) return;
  const { top, bottom } = scroller.getBoundingClientRect();
  const visible = (row) => {
    const rect = row.getBoundingClientRect();
    return rect.bottom > top && rect.top < bottom;
  };
  const anchor = focused?.matches("[data-pick-node]") && visible(focused)
    ? focused : Array.prototype.find.call(rows, visible);
  const offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
  return () => {
    scroller.scrollTop = anchor?.isConnected
      ? scroller.scrollTop + anchor.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset
      : scrollTop;
  };
}

function positionMapTooltip({ clusters, interactive, touchMode, keyboard }) {
  const tooltip = mapTooltip;
  const anchor = clusters[0];
  const { _cxPct: xPct, _cyPct: yPct } = anchor;
  const nodes = clusters.length === 1 ? anchor.nodes : clusters.flatMap(cluster => cluster.nodes);
  const alignRight = xPct > 58;
  const placeBelow = yPct < 42;

  tooltip.classList.toggle("pointer-events-none", !interactive);
  tooltip.classList.toggle("pointer-events-auto", interactive);

  let heading = "";
  let rows;
  const multi = nodes.length > 1;
  if (!multi) {
    const n = nodes[0];
    const color = nodeStatusColor(n);
    const inner = `
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 items-center gap-1.5">
          ${renderFlagBadge(n.region, "sm")}
          <span class="truncate font-medium">${escapeHtml(n.name)}</span>
        </div>
        <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style="background: ${color};"></span>
      </div>
      <div class="mt-1.5 flex items-center justify-between mono-num text-[10.5px]" style="color: var(--muted-foreground);">
        <span>CPU ${n.online ? n.cpu.toFixed(1) + "%" : "—"}</span>
        <span>↑ ${n.online ? formatRate(n.netOut) : "0 B/s"}</span>
      </div>
    `;
    rows = interactive
      ? `<button type="button" data-pick-node="${escapeHtml(n.uuid)}" class="block w-full cursor-pointer text-left">${inner}</button>`
      : `<div>${inner}</div>`;
  } else {
    const sorted = sortNodesBySeverity(nodes);
    const regions = new Set(nodes.map((n) => String(n.region || "").trim().toUpperCase()).filter(Boolean));
    const sameRegion = regions.size === 1;
    const cityLabel = sameRegion
      ? formatCityName(nodes[0].city || nodes[0].region)
      : (state.lang === "en" ? `${nodes.length} nearby nodes` : `${nodes.length} 个邻近节点`);
    const headerIcon = sameRegion
      ? renderFlagBadge(nodes[0].region, "sm")
      : `<svg class="h-3.5 w-3.5 shrink-0" style="color: var(--muted-foreground);" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>`;
    const onlineCnt = nodes.filter((n) => n.online).length;
    const rowPadClass = touchMode || state.mobileAppMode ? "px-2 py-2" : "px-1.5 py-1";
    heading = `
      <div class="flex items-center gap-1.5 font-medium">
        ${headerIcon}
        <span>${escapeHtml(cityLabel)}</span>
      </div>
      <span class="mono-num text-[10px]" style="color: var(--muted-foreground);">${onlineCnt}/${nodes.length} ${t("online")}</span>`;
    rows = sorted.map((n) => `
      <button type="button" data-pick-node="${escapeHtml(n.uuid)}" class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm ${rowPadClass} text-left transition-colors hover:bg-white/10">
        <span class="flex min-w-0 items-center gap-1.5">
          <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style="background: ${nodeStatusColor(n)};"></span>
          ${!sameRegion ? renderFlagBadge(n.region, "sm") : ""}
          <span class="truncate">${escapeHtml(n.name)}</span>
        </span>
        <span class="mono-num shrink-0 text-[10px]" style="color: var(--muted-foreground);">${n.online ? n.cpu.toFixed(0) + "%" : t("offline")}</span>
      </button>`).join("");
  }

  const focused = tooltip.contains(document.activeElement) ? document.activeElement : null;
  const list = tooltip.querySelector("[data-map-tip-list]");
  const restoreList = list && preserveMapTooltipScroll(list, list.children, focused);
  const restoreTip = list && preserveMapTooltipScroll(tooltip, list.children, focused);
  mapTooltipMarkup.innerHTML = `
    <div ${multi ? 'class="mb-1.5 flex items-center justify-between gap-2 pb-0.5"' : "hidden"}>${heading}</div>
    <div data-map-tip-list ${multi ? 'class="max-h-36 space-y-1 overflow-y-auto"' : ""}>${rows}</div>
  `;
  morphdom(tooltip, mapTooltipMarkup, {
    childrenOnly: true,
    getNodeKey: element => element.dataset?.pickNode,
    onBeforeElUpdated: (current, next) => !current.isEqualNode(next),
  });

  // Reveal first to measure actual rendered dimensions, then clamp inside the map.
  tooltip.classList.remove("hidden");
  const vw = mapViewport.clientWidth;
  const vh = mapViewport.clientHeight;
  const tipW = tooltip.offsetWidth;
  const tipH = tooltip.offsetHeight;
  const pad = 8;
  const gap = 12;
  const anchorX = (xPct / 100) * vw;
  const anchorY = (yPct / 100) * vh;

  let left = alignRight ? anchorX - tipW - gap : anchorX + gap;
  if (left < pad) left = anchorX + gap;
  left = Math.max(pad, Math.min(left, vw - tipW - pad));

  let top = placeBelow ? anchorY + gap : anchorY - tipH - gap;
  if (top < pad) top = anchorY + gap;
  top = Math.max(pad, Math.min(top, vh - tipH - pad));

  tooltip.style.left = `${Math.round(left)}px`;
  tooltip.style.top = `${Math.round(top)}px`;
  if (focused && focused !== document.activeElement) {
    const nextFocus = tooltip.contains(focused)
      ? focused : keyboard ? tooltip.querySelector("[data-pick-node]") : mapCanvas;
    nextFocus?.focus({ preventScroll: true });
  }
  restoreList?.();
  restoreTip?.();
}

function renderOverviewLayout() {
  const hero = document.getElementById("overview-hero");
  const mapPanel = document.getElementById("world-map-panel");
  const mapViewport = document.getElementById("map-viewport");
  const summaryPanel = document.getElementById("summary-bar");
  const eventPanel = document.getElementById("event-feed-panel");
  const eventInner = document.getElementById("event-feed-inner");
  const wordmarkWrap = document.getElementById("hero-wordmark-wrap");

  const showMap = Boolean(state.settings.show_world_map);
  const showSummary = Boolean(state.settings.show_summary_bar);
  const showEvents = Boolean(state.settings.show_event_feed);
  const showClock = Boolean(state.settings.show_map_clock);
  const visibleCount = (showMap ? 1 : 0) + (showSummary ? 1 : 0) + (showEvents ? 1 : 0);
  const hasHero = visibleCount > 0;

  const mapClockEl = document.getElementById("map-clock");
  mapClockEl.classList.toggle("hidden", !showClock);
  mapClockEl.classList.toggle("inline-flex", showClock);
  if (showClock) renderMapClock(Date.now());

  // Keep wordmark tucked behind the top panels when hero is visible; cleanly spaced if all hero panels are hidden
  const carouselActive = Boolean(isOverviewCarouselViewport() && state.settings.mobile_overview_inline && visibleCount > 1);
  state.hasHero = hasHero;
  const stageEl = document.getElementById("sg-stage");
  stageEl?.setAttribute("data-mobile-overview", state.settings.mobile_overview_inline ? "inline" : "tab");
  stageEl?.setAttribute("data-overview-carousel", String(carouselActive));
  wordmarkWrap.dataset.overlap = String(state.mobileAppMode ? true : hasHero);
  const dockOverviewBtn = document.getElementById("dock-tab-overview");
  if (dockOverviewBtn) dockOverviewBtn.hidden = !hasHero || Boolean(state.settings.mobile_overview_inline);
  if (state.mobileAppMode && (!hasHero || state.settings.mobile_overview_inline) && state.mobileTab === "overview") {
    state.mobileTab = "nodes";
    stageEl?.setAttribute("data-mobile-tab", "nodes");
  }

  // Reset base panel classes cleanly (applying hidden AFTER base classes so toggles always work reliably)
  if (!hasHero) {
    hero.className = "hidden";
  } else if (visibleCount === 3) {
    hero.className = "relative z-10 grid w-full items-stretch gap-4 lg:grid-cols-[1.5fr_1fr] xl:grid-cols-[1.45fr_0.95fr_0.82fr]";
  } else if (visibleCount === 2) {
    if (showMap) {
      hero.className = "relative z-10 grid w-full items-stretch gap-4 lg:grid-cols-[1.58fr_1fr]";
    } else {
      hero.className = "relative z-10 grid w-full items-stretch gap-4 lg:grid-cols-[1.28fr_1fr]";
    }
  } else {
    hero.className = "relative z-10 grid w-full grid-cols-1 gap-4";
  }

  mapPanel.className = showMap
    ? "glass-panel relative order-1 flex min-w-0 flex-col overflow-hidden rounded-lg px-4 pt-3.5 pb-4"
    : "hidden";

  if (mapViewport) {
    if (showMap && carouselActive) {
      mapViewport.className = "relative min-h-0 flex-1 w-full overflow-hidden rounded-lg";
      mapViewport.style.aspectRatio = "";
      mapViewport.style.maxHeight = "";
    } else if (showMap && visibleCount === 1) {
      mapViewport.className = "relative h-[340px] w-full overflow-hidden rounded-lg sm:h-[400px]";
      mapViewport.style.aspectRatio = "";
      mapViewport.style.maxHeight = "";
    } else {
      mapViewport.className = "relative w-full overflow-hidden rounded-lg";
      mapViewport.style.aspectRatio = "1024 / 473";
      mapViewport.style.maxHeight = "400px";
    }
  }

  const roomy = state.settings.card_density === "roomy";

  if (!showSummary) {
    summaryPanel.className = "hidden";
  } else if (visibleCount === 3) {
    // When 3 panels are enabled and width < xl (not enough for 3 columns), Network & Traffic drops to full-width row 2 (order-3)
    // while Live Events swaps up beside the map (order-2); on xl+, Network & Traffic sits in the middle column (xl:order-2).
    summaryPanel.className = `glass-panel relative order-3 flex ${roomy ? "h-[300px]" : "h-[280px]"} min-w-0 flex-col overflow-hidden rounded-lg lg:col-span-2 xl:order-2 xl:col-span-1 xl:h-full xl:min-h-0`;
  } else if (showMap) {
    summaryPanel.className = `glass-panel relative order-2 flex h-full ${roomy ? "min-h-[300px]" : "min-h-[280px]"} min-w-0 flex-col overflow-hidden rounded-lg lg:min-h-0`;
  } else {
    summaryPanel.className = `glass-panel relative order-1 flex ${roomy ? "h-[340px] sm:h-[360px]" : "h-[320px] sm:h-[340px]"} min-w-0 flex-col overflow-hidden rounded-lg`;
  }

  if (!showEvents) {
    eventPanel.className = "hidden";
  } else if (visibleCount === 3) {
    eventPanel.className = `glass-panel relative order-2 flex ${roomy ? "min-h-[260px]" : "min-h-[240px]"} min-w-0 flex-col overflow-hidden rounded-lg lg:min-h-0 xl:order-3`;
    if (eventInner) eventInner.className = `flex ${roomy ? "max-h-[280px]" : "max-h-[260px]"} min-h-0 flex-1 flex-col lg:absolute lg:inset-0 lg:max-h-none`;
  } else if (visibleCount === 2 && showMap) {
    eventPanel.className = `glass-panel relative order-2 flex ${roomy ? "min-h-[280px]" : "min-h-[260px]"} min-w-0 flex-col overflow-hidden rounded-lg lg:min-h-0`;
    if (eventInner) eventInner.className = `flex ${roomy ? "max-h-[280px]" : "max-h-[260px]"} min-h-0 flex-1 flex-col lg:absolute lg:inset-0 lg:max-h-none`;
  } else if (visibleCount === 2) {
    eventPanel.className = `glass-panel relative order-2 flex ${roomy ? "h-[340px] sm:h-[360px]" : "h-[320px] sm:h-[340px]"} min-w-0 flex-col overflow-hidden rounded-lg`;
    if (eventInner) eventInner.className = "flex h-full min-h-0 flex-1 flex-col";
  } else {
    eventPanel.className = `glass-panel relative order-1 flex ${roomy ? "h-[320px]" : "h-[300px]"} min-w-0 flex-col overflow-hidden rounded-lg`;
    if (eventInner) eventInner.className = "flex h-full min-h-0 flex-1 flex-col";
  }

  syncOverviewCarousel({ active: carouselActive });
}

const NARROW_OVERVIEW_MQ = "(max-width: 1023px)";
const narrowOverviewMedia = window.matchMedia ? window.matchMedia(NARROW_OVERVIEW_MQ) : null;

function isOverviewCarouselViewport() {
  return Boolean(state.mobileAppMode || (narrowOverviewMedia && narrowOverviewMedia.matches));
}

function isOverviewCarouselActive() {
  return Boolean(isOverviewCarouselViewport() && state.settings.mobile_overview_inline && overviewCarousel.slides.length > 1);
}

function getEligibleEventCount() {
  return (state.loggedIn
    ? eventFeed.items
    : eventFeed.items.filter((ev) => ev.type !== "expiring")).length;
}

const overviewCarousel = {
  slides: [],
  activeIndex: 0,
  settledIndex: -1,
  pendingTargetIndex: null,
  selectedSlideId: null,
  userInteracted: false,
  lastLayoutSig: "",
  lastMarkersSig: "",
  scrollRaf: 0,
  settleTimer: 0,
  inited: false,
};

function getOverviewCarouselPlan() {
  const mapPanel = document.getElementById("world-map-panel");
  const summaryPanel = document.getElementById("summary-bar");
  const eventPanel = document.getElementById("event-feed-panel");
  const showMap = Boolean(state.settings.show_world_map && mapPanel);
  const showSummary = Boolean(state.settings.show_summary_bar && summaryPanel);
  const showEvents = Boolean(state.settings.show_event_feed && eventPanel);
  const hasEvents = getEligibleEventCount() > 0;

  const mapSlide = showMap ? { id: "map", el: mapPanel, label: t("mapTitle") } : null;
  const summarySlide = showSummary ? { id: "summary", el: summaryPanel, label: t("networkTitle") } : null;
  const eventsSlide = showEvents ? { id: "events", el: eventPanel, label: t("eventsTitle") } : null;

  let slides = [];
  let priorityIndex = 0;

  if (mapSlide && summarySlide && eventsSlide) {
    // 3 cards: put the priority card in the center (index 1) so both neighbors peek at screen edges.
    if (hasEvents) {
      slides = [mapSlide, eventsSlide, summarySlide];
    } else {
      slides = [mapSlide, summarySlide, eventsSlide];
    }
    priorityIndex = 1;
  } else if (summarySlide && eventsSlide) {
    slides = hasEvents ? [eventsSlide, summarySlide] : [summarySlide, eventsSlide];
    priorityIndex = 0;
  } else if (mapSlide && summarySlide) {
    slides = [mapSlide, summarySlide];
    priorityIndex = 1;
  } else if (mapSlide && eventsSlide) {
    slides = [mapSlide, eventsSlide];
    priorityIndex = hasEvents ? 1 : 0;
  } else {
    slides = [mapSlide, summarySlide, eventsSlide].filter(Boolean);
    priorityIndex = 0;
  }

  return { slides, priorityIndex, hasEvents };
}

function getSelectedOverviewSlideIndex(slides = overviewCarousel.slides) {
  return slides.findIndex(slide => slide.id === overviewCarousel.selectedSlideId);
}

function getOverviewSlideScrollLeft(hero, slideEl) {
  if (!hero || !slideEl) return 0;
  return Math.max(0, Math.round(slideEl.offsetLeft - (hero.clientWidth - slideEl.offsetWidth) / 2));
}

function findNearestOverviewSlideIndex(hero, slides) {
  if (!hero || !slides.length) return 0;
  const center = hero.scrollLeft + hero.clientWidth / 2;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < slides.length; i++) {
    const el = slides[i].el;
    const slideCenter = el.offsetLeft + el.offsetWidth / 2;
    const dist = Math.abs(slideCenter - center);
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function computeOverviewCarouselProgress(hero, slides) {
  if (!hero || slides.length <= 1) return 0;
  const scrollX = hero.scrollLeft;
  const snaps = slides.map((s) => getOverviewSlideScrollLeft(hero, s.el));
  if (scrollX <= snaps[0]) return 0;
  const lastIdx = snaps.length - 1;
  if (scrollX >= snaps[lastIdx]) return lastIdx;
  for (let i = 0; i < lastIdx; i++) {
    if (scrollX >= snaps[i] && scrollX <= snaps[i + 1]) {
      const span = Math.max(1, snaps[i + 1] - snaps[i]);
      return i + (scrollX - snaps[i]) / span;
    }
  }
  return findNearestOverviewSlideIndex(hero, slides);
}

function updateOverviewCarouselMarkers(activeIdx, continuousPos = activeIdx) {
  const markersEl = document.getElementById("overview-carousel-markers");
  if (!markersEl) return;
  overviewCarousel.activeIndex = activeIdx;
  const clampedPos = Math.max(0, Math.min(Math.max(0, overviewCarousel.slides.length - 1), continuousPos));
  markersEl.querySelectorAll(".sg-carousel-dot").forEach((btn, idx) => {
    if (idx === activeIdx) btn.setAttribute("aria-current", "true");
    else btn.removeAttribute("aria-current");
    const bar = btn.querySelector(".sg-carousel-dot-bar");
    if (bar) {
      const closeness = Math.max(0, 1 - Math.abs(clampedPos - idx));
      bar.style.setProperty("--sg-dot-p", closeness.toFixed(4));
    }
  });
}

function scrollOverviewCarouselTo(index, { instant = false, userInitiated = false } = {}) {
  const hero = document.getElementById("overview-hero");
  const slides = overviewCarousel.slides;
  if (!hero || !slides.length) return;
  const clamped = Math.max(0, Math.min(slides.length - 1, index));
  const targetSlide = slides[clamped];
  const targetLeft = getOverviewSlideScrollLeft(hero, targetSlide.el);
  const reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const useInstant = instant || reducedMotion;

  if (userInitiated) {
    overviewCarousel.userInteracted = true;
    overviewCarousel.selectedSlideId = targetSlide.id;
    overviewCarousel.pendingTargetIndex = useInstant ? null : clamped;
    if (useInstant) {
      updateOverviewCarouselMarkers(clamped, clamped);
    } else {
      // Mark accessible current target immediately while letting live scroll frames morph dot widths 1:1.
      const markersEl = document.getElementById("overview-carousel-markers");
      markersEl?.querySelectorAll(".sg-carousel-dot").forEach((btn, idx) => {
        if (idx === clamped) btn.setAttribute("aria-current", "true");
        else btn.removeAttribute("aria-current");
      });
    }
  }
  hero.scrollTo({ left: targetLeft, behavior: useInstant ? "instant" : "smooth" });
  if (useInstant) {
    overviewCarousel.pendingTargetIndex = null;
    overviewCarousel.settledIndex = clamped;
    updateOverviewCarouselMarkers(clamped, clamped);
  }
}

function handleOverviewCarouselSettle() {
  // A resize can fire scrollend for the old snap before we re-center by slide ID.
  if (resizeRaf && overviewCarousel.selectedSlideId) return;
  const hero = document.getElementById("overview-hero");
  const slides = overviewCarousel.slides;
  if (!hero || !slides.length) return;
  const nearest = findNearestOverviewSlideIndex(hero, slides);
  overviewCarousel.pendingTargetIndex = null;
  updateOverviewCarouselMarkers(nearest, nearest);
  const prevSettled = overviewCarousel.settledIndex;
  overviewCarousel.settledIndex = nearest;
  if (overviewCarousel.userInteracted) overviewCarousel.selectedSlideId = slides[nearest].id;
  if (overviewCarousel.userInteracted && prevSettled !== -1 && prevSettled !== nearest) {
    const statusEl = document.getElementById("overview-carousel-status");
    const slide = slides[nearest];
    if (statusEl && slide) {
      statusEl.textContent = state.lang === "zh-CN"
        ? `第 ${nearest + 1} / ${slides.length} 张：${slide.label}`
        : `Slide ${nearest + 1} of ${slides.length}: ${slide.label}`;
    }
  }
}

function initOverviewCarousel() {
  if (overviewCarousel.inited) return;
  const hero = document.getElementById("overview-hero");
  if (!hero) return;
  overviewCarousel.inited = true;

  const markManualTouch = () => {
    if (!isOverviewCarouselActive()) return;
    overviewCarousel.userInteracted = true;
    overviewCarousel.selectedSlideId ??= overviewCarousel.slides[overviewCarousel.activeIndex]?.id ?? null;
    overviewCarousel.pendingTargetIndex = null;
  };
  hero.addEventListener("touchstart", markManualTouch, { passive: true });
  hero.addEventListener("pointerdown", markManualTouch, { passive: true });
  hero.addEventListener("wheel", (e) => {
    if (!isOverviewCarouselActive()) return;
    if (Math.abs(e.deltaX) > 2 || e.shiftKey) markManualTouch();
  }, { passive: true });

  // Clicking a peeking neighbor card brings it smoothly into center without triggering inner actions
  hero.addEventListener("click", (e) => {
    if (!isOverviewCarouselActive()) return;
    const slides = overviewCarousel.slides;
    if (slides.length <= 1) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;
    const slideIdx = slides.findIndex((s) => s.el.contains(target));
    if (slideIdx !== -1 && slideIdx !== overviewCarousel.activeIndex) {
      e.preventDefault();
      e.stopPropagation();
      scrollOverviewCarouselTo(slideIdx, { userInitiated: true });
    }
  }, true);

  const markersEl = document.getElementById("overview-carousel-markers");
  markersEl?.addEventListener("keydown", (e) => {
    if (!isOverviewCarouselActive()) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      const delta = e.key === "ArrowRight" ? 1 : -1;
      const next = Math.max(0, Math.min(overviewCarousel.slides.length - 1, overviewCarousel.activeIndex + delta));
      scrollOverviewCarouselTo(next, { userInitiated: true });
      markersEl.querySelector(`[data-carousel-idx="${next}"]`)?.focus();
    }
  });

  const supportsScrollEnd = "onscrollend" in window;
  hero.addEventListener("scroll", () => {
    if (!isOverviewCarouselActive()) return;
    if (!supportsScrollEnd) {
      clearTimeout(overviewCarousel.settleTimer);
      overviewCarousel.settleTimer = setTimeout(handleOverviewCarouselSettle, 120);
    }
    if (overviewCarousel.scrollRaf) return;
    overviewCarousel.scrollRaf = requestAnimationFrame(() => {
      overviewCarousel.scrollRaf = 0;
      const slides = overviewCarousel.slides;
      if (!slides.length) return;
      const pos = computeOverviewCarouselProgress(hero, slides);
      const activeIdx = overviewCarousel.pendingTargetIndex ?? Math.round(pos);
      updateOverviewCarouselMarkers(activeIdx, pos);
    });
  }, { passive: true });

  if (supportsScrollEnd) {
    hero.addEventListener("scrollend", () => {
      if (!isOverviewCarouselActive()) return;
      handleOverviewCarouselSettle();
    }, { passive: true });
  }
}

function syncOverviewCarousel({ active = Boolean(isOverviewCarouselViewport() && state.settings.mobile_overview_inline && state.hasHero) } = {}) {
  const hero = document.getElementById("overview-hero");
  const controls = document.getElementById("overview-carousel-controls");
  const markersEl = document.getElementById("overview-carousel-markers");
  const statusEl = document.getElementById("overview-carousel-status");
  const mapPanel = document.getElementById("world-map-panel");
  const summaryPanel = document.getElementById("summary-bar");
  const eventPanel = document.getElementById("event-feed-panel");

  if (!hero) return;

  const plan = (active || overviewCarousel.selectedSlideId) ? getOverviewCarouselPlan() : null;
  const selectedIndex = plan ? getSelectedOverviewSlideIndex(plan.slides) : -1;
  if (selectedIndex < 0 && overviewCarousel.selectedSlideId) {
    overviewCarousel.selectedSlideId = null;
    overviewCarousel.userInteracted = false;
    overviewCarousel.pendingTargetIndex = null;
    if (statusEl) statusEl.textContent = "";
  }

  if (!active) {
    hero.removeAttribute("aria-roledescription");
    hero.removeAttribute("aria-label");
    for (const panel of [mapPanel, summaryPanel, eventPanel]) {
      if (!panel) continue;
      panel.style.order = "";
      panel.removeAttribute("role");
      panel.removeAttribute("aria-roledescription");
      panel.removeAttribute("aria-label");
    }
    if (controls) controls.hidden = true;
    if (statusEl) statusEl.textContent = "";
    overviewCarousel.slides = [];
    overviewCarousel.pendingTargetIndex = null;
    overviewCarousel.lastLayoutSig = "";
    overviewCarousel.lastMarkersSig = "";
    return;
  }

  initOverviewCarousel();
  const isZh = state.lang === "zh-CN";
  const { slides, priorityIndex, hasEvents } = plan;
  overviewCarousel.slides = slides;
  if (slides.length <= 1) {
    if (controls) controls.hidden = true;
    return;
  }

  hero.setAttribute("aria-roledescription", "carousel");
  hero.setAttribute("aria-label", isZh ? "概览卡片轮播" : "Overview highlights");

  for (const panel of [mapPanel, summaryPanel, eventPanel]) {
    if (!panel) continue;
    panel.style.order = "";
    panel.removeAttribute("role");
    panel.removeAttribute("aria-roledescription");
    panel.removeAttribute("aria-label");
  }
  slides.forEach((slide, idx) => {
    slide.el.style.order = String(idx + 1);
    slide.el.setAttribute("role", "group");
    slide.el.setAttribute("aria-roledescription", "slide");
    slide.el.setAttribute("aria-label", isZh
      ? `第 ${idx + 1} / ${slides.length} 张：${slide.label}`
      : `${idx + 1} of ${slides.length}: ${slide.label}`);
  });

  if (controls) controls.hidden = slides.length <= 1;
  if (markersEl) {
    markersEl.setAttribute("aria-label", isZh ? "切换概览卡片" : "Choose overview slide");
    const markersSig = `${state.lang}|${slides.map((s) => s.id).join(",")}`;
    if (overviewCarousel.lastMarkersSig !== markersSig) {
      overviewCarousel.lastMarkersSig = markersSig;
      markersEl.innerHTML = slides.map((slide, idx) => `
        <button type="button" class="sg-carousel-dot" data-carousel-idx="${idx}" aria-label="${escapeHtml(isZh ? `查看${slide.label}` : `Show ${slide.label}`)}">
          <span class="sg-carousel-dot-bar" aria-hidden="true"></span>
        </button>
      `).join("");
      markersEl.querySelectorAll(".sg-carousel-dot").forEach((btn) => {
        btn.addEventListener("click", () => {
          const idx = Number(btn.getAttribute("data-carousel-idx"));
          scrollOverviewCarouselTo(idx, { userInitiated: true });
        });
      });
    }
  }

  const layoutSig = `${slides.map((s) => s.id).join(",")}|${priorityIndex}|${hasEvents ? 1 : 0}`;
  const layoutChanged = overviewCarousel.lastLayoutSig !== layoutSig;
  overviewCarousel.lastLayoutSig = layoutSig;

  if (layoutChanged && selectedIndex >= 0) {
    // Re-center the chosen card on the new track before the next paint.
    scrollOverviewCarouselTo(selectedIndex, { instant: true });
  } else if (!overviewCarousel.userInteracted && (layoutChanged || overviewCarousel.settledIndex === -1)) {
    requestAnimationFrame(() => {
      if (!isOverviewCarouselActive() || overviewCarousel.userInteracted || overviewCarousel.lastLayoutSig !== layoutSig) return;
      scrollOverviewCarouselTo(priorityIndex, { instant: true, userInitiated: false });
      renderMapMarkers();
      drawNetSlatsChartCanvas();
    });
  } else {
    updateOverviewCarouselMarkers(overviewCarousel.pendingTargetIndex ?? Math.min(overviewCarousel.activeIndex, slides.length - 1));
  }
}

// ---- Real-time Telemetry Event Feed (Derived strictly from public node telemetry & state diffs) ----
const eventFeed = {
  items: [],
  nextId: 1,
  highCpuSet: new Set(),
};

function formatEventMessage(ev) {
  const en = state.lang === "en";
  switch (ev.type) {
    case "offline":
      return en ? "Node offline · No heartbeat" : "节点离线 · 心跳中断";
    case "high_cpu":
      return en
        ? `High CPU ${ev.cpu.toFixed(1)}% · Load ${ev.load.toFixed(2)}`
        : `CPU ${ev.cpu.toFixed(1)}% 高载 · Load ${ev.load.toFixed(2)}`;
    case "recovered":
      return en
        ? `CPU settled at ${ev.cpu.toFixed(1)}% · Back to normal`
        : `CPU 回落至 ${ev.cpu.toFixed(1)}% · 已恢复正常`;
    case "quota":
      return en
        ? `Monthly traffic at ${ev.pct.toFixed(0)}% (${ev.used.toFixed(2)}/${ev.limit.toFixed(1)} TB)`
        : `月流量已用 ${ev.pct.toFixed(0)}%（${ev.used.toFixed(2)}/${ev.limit.toFixed(1)} TB）`;
    case "expiring":
      return en
        ? `Expires in ${ev.days} ${ev.days === 1 ? "day" : "days"} · ${formatPriceLabel(ev.price)}`
        : `距到期仅剩 ${ev.days} 天 · ${ev.price}`;
    case "online":
      return en ? "Node reconnected · Online" : "节点重连 · 已恢复在线";
    case "reboot":
      return en ? "System reboot detected" : "检测到节点系统重启";
    default:
      return "";
  }
}

function eventSeverityColor(sev) {
  if (sev === "danger") return "var(--sg-danger)";
  if (sev === "warn") return "var(--sg-warn)";
  if (sev === "success") return "var(--sg-success)";
  return "var(--sg-subtle-fg)";
}

function updateEvents(previous, at) {
  const byId = new Map(previous.map(node => [node.uuid, node]));
  const current = [];
  for (const n of state.nodes) {
    const old = byId.get(n.uuid);
    const add = (type, severity, fields = {}) => current.push({
      id: eventFeed.nextId++, nodeUuid: n.uuid, nodeName: n.name,
      type, severity, isAlert: severity !== 'success', timeStr: fmtClock(at), ...fields,
    });
    if (!n.online) {
      eventFeed.highCpuSet.delete(n.uuid);
      if (!old || old.online) add('offline', 'danger');
      continue;
    }
    const wasHigh = eventFeed.highCpuSet.has(n.uuid);
    if (n.cpu >= 88 && !wasHigh) {
      eventFeed.highCpuSet.add(n.uuid);
      add('high_cpu', 'warn', { cpu: n.cpu, load: n.load });
    } else if (wasHigh && n.cpu < 78) {
      eventFeed.highCpuSet.delete(n.uuid);
      add('recovered', 'success', { cpu: n.cpu });
    }
    const pct = n.trafficUsedTB / n.trafficLimitTB * 100;
    if (n.trafficLimitTB > 0 && pct >= 85 && !(old?.trafficLimitTB > 0 && old.trafficUsedTB / old.trafficLimitTB >= 0.85)) {
      add('quota', pct >= 98 ? 'danger' : 'warn', { pct, used: n.trafficUsedTB, limit: n.trafficLimitTB });
    }
    if (state.loggedIn && n.expireDays !== null && n.expireDays <= 7 && n.expireDays !== old?.expireDays) {
      add('expiring', 'warn', { days: n.expireDays, price: n.price });
    }
    if (old && !old.online) add('online', 'success');
    if (old?.online && n.uptimeSec > 0 && n.uptimeSec < old.uptimeSec) add('reboot', 'warn');
  }
  const order = { offline: 0, high_cpu: 1, quota: 2, expiring: 3 };
  if (!previous.length) current.sort((a, b) => order[a.type] - order[b.type]);
  if (current.length) eventFeed.items = [...current, ...eventFeed.items].slice(0, 32);
  renderEventFeed();
}

let lastEventListHtml = null;

function renderEventFeed() {
  if (!state.settings.show_event_feed) return;
  const inner = document.getElementById("event-feed-inner");
  if (!inner) return;

  const eligibleItems = state.loggedIn
    ? eventFeed.items
    : eventFeed.items.filter((ev) => ev.type !== "expiring");
  const alertCount = eligibleItems.filter((ev) => ev.isAlert).length;
  const visibleItems = state.eventFilter === "alert"
    ? eligibleItems.filter((ev) => ev.isAlert)
    : eligibleItems;

  if (!inner.dataset.inited) {
    inner.dataset.inited = "1";
    lastEventListHtml = null;
    inner.innerHTML = `
      <div class="sg-panel-header shrink-0 px-4 pt-3.5 pb-0.5">
        <div class="flex min-w-0 items-center gap-2">
          <h2 class="sg-panel-title">
            <svg class="sg-panel-title-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></svg>
            <span id="event-feed-title" class="truncate"></span>
          </h2>
          <span id="event-feed-alert-badge" class="mono-num hidden shrink-0 items-center gap-1 text-[11px]" style="color: var(--muted-foreground);"><span class="h-[6px] w-[6px] rounded-[1.5px]" style="background: var(--sg-danger);"></span><span id="event-feed-alert-num"></span></span>
        </div>
        ${renderSegmentedTabs({
          id: "event-filters",
          ariaLabelledBy: "event-feed-title",
          listClass: "inline-flex h-9 shrink-0",
          attr: "data-evfilter",
          options: [
            ["all", "", `<svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg>`],
            ["alert", "", `<svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.27 4.99 2.84 18a2 2 0 0 0 1.74 3h14.84a2 2 0 0 0 1.74-3L13.73 4.99a2 2 0 0 0-3.46 0ZM12 9v4m0 4h.01"/></svg>`],
          ],
        })}
      </div>
      <p id="event-connection-status" role="status" class="h-5 shrink-0 truncate px-4 text-[11px] leading-5" style="color: var(--sg-warn);"></p>
      <div id="event-feed-list" class="sg-scroll-thin min-h-0 flex-1 overflow-y-auto px-2 pb-2.5"></div>
    `;
    inner.querySelectorAll("[data-evfilter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.eventFilter = btn.getAttribute("data-evfilter");
        renderEventFeed();
      });
    });
  }

  const showHeaderConnectionStatus = !state.privateSite && (
    state.connection === "disconnected" ||
    state.connection === "stale" ||
    (state.nodes.length > 0 && state.connection !== "live" && state.connection !== "paused")
  );
  const evTitleEl = document.getElementById("event-feed-title");
  if (evTitleEl) evTitleEl.textContent = t("eventsTitle");
  const statusEl = document.getElementById("event-connection-status");
  if (statusEl) {
    const statusText = showHeaderConnectionStatus ? connectionMessage() : "";
    if (statusEl.textContent !== statusText) {
      statusEl.textContent = statusText;
      if (statusText) statusEl.title = statusText;
      else statusEl.removeAttribute("title");
    }
  }
  const evAlertBadge = document.getElementById("event-feed-alert-badge");
  const evAlertNum = document.getElementById("event-feed-alert-num");
  if (evAlertBadge && evAlertNum) {
    if (alertCount > 0) {
      evAlertNum.textContent = String(alertCount);
      evAlertBadge.classList.remove("hidden");
      evAlertBadge.classList.add("inline-flex");
    } else {
      evAlertBadge.classList.add("hidden");
      evAlertBadge.classList.remove("inline-flex");
    }
  }
  inner.querySelectorAll("[data-evfilter]").forEach((btn) => {
    const key = btn.getAttribute("data-evfilter");
    const active = state.eventFilter === key;
    btn.setAttribute("data-active", String(active));
    btn.setAttribute("aria-pressed", String(active));
    btn.lastElementChild.textContent = key === "all" ? t("eventsAll") : t("eventsAlerts");
  });

  const listEl = document.getElementById("event-feed-list");
  if (!listEl) return;

  const nextListHtml = visibleItems.length ? visibleItems.map((ev) => {
    const evNode = state.nodes.find((x) => x.uuid === ev.nodeUuid);
    const evRegion = ev.region || (evNode ? evNode.region : "");
    return `
    <button type="button" data-event-node="${escapeHtml(ev.nodeUuid)}" class="sg-event-row flex w-full items-start gap-2 rounded-sm px-2 py-1.5 text-left">
      <span class="mt-[5px] h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style="background: ${eventSeverityColor(ev.severity)};"></span>
      <div class="min-w-0 flex-1">
        <div class="flex items-center justify-between gap-2">
          <span class="flex min-w-0 items-center gap-1.5 text-[11.5px] font-medium">
            ${renderFlagBadge(evRegion, "sm")}
            <span class="truncate" style="color: var(--foreground);">${escapeHtml(ev.nodeName)}</span>
          </span>
          <span class="mono-num shrink-0 text-[10px]" style="color: var(--sg-subtle-fg);">${ev.timeStr}</span>
        </div>
        <div class="mt-0.5 truncate text-[10.5px] mono-num" style="color: var(--muted-foreground);">${escapeHtml(formatEventMessage(ev))}</div>
      </div>
    </button>
  `;
  }).join("") : showHeaderConnectionStatus ? "" : `
    <div class="flex h-full min-h-[140px] flex-col items-center justify-center gap-2 text-center text-[11.5px]" style="color: var(--muted-foreground);">
      <span class="h-[6px] w-[6px] rounded-[1.5px]" style="background: ${state.connection === 'live' ? 'var(--sg-success)' : state.connection === 'paused' ? 'var(--sg-subtle-fg)' : 'var(--sg-warn)'};"></span>
      <span>${state.connection === 'live' ? t(state.eventFilter === "alert" ? "eventsEmptyAlerts" : "eventsHealthy") : connectionMessage()}</span>
    </div>
  `;

  if (nextListHtml !== lastEventListHtml) {
    lastEventListHtml = nextListHtml;
    listEl.innerHTML = nextListHtml;
    listEl.querySelectorAll("[data-event-node]").forEach((row) => {
      row.addEventListener("click", () => {
        openDetailRoute(row.getAttribute("data-event-node"), row);
      });
    });
  }
  if (isOverviewCarouselActive() && !overviewCarousel.userInteracted) {
    syncOverviewCarousel({ active: true });
  }
}

// ---- Real-time Network Throughput rolling buffers & timestamps ----
function fmtClock(ms) {
  const d = new Date(ms);
  const pad2 = (n) => String(n).padStart(2, "0");
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function fmtRateTick(mbps) {
  if (!Number.isFinite(mbps) || mbps <= 0) return "0";
  const bps = mbps * 1024 * 1024;
  if (bps < 1024) return `${Math.round(bps)}B`;
  if (bps < 1024 * 1024) {
    const kb = bps / 1024;
    return `${kb >= 10 ? Math.round(kb) : kb.toFixed(1)}K`;
  }
  if (bps < 1024 * 1024 * 1024) {
    const mb = bps / (1024 * 1024);
    return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)}M`;
  }
  const gb = bps / (1024 * 1024 * 1024);
  return `${gb >= 10 ? Math.round(gb) : gb.toFixed(1)}G`;
}

const netTelemetry = { frames: [] };
const netUnifiedHover = { clientX: null, clientY: 0, kind: null, col: -1 };

function positionLiveNetworkTimeRow(row, baselineY, rightInset) {
  if (!row) return;
  row.style.top = `${Math.round(baselineY + 7)}px`;
  row.style.insetInlineEnd = `${rightInset}px`;
}

let netUnifiedMeta = null;

// Attenuate the slats without painting over the underlying glass.
function fadeNetworkSlats(ctx, W, H, upBarTopY, upBaseLineY, downHeaderY, downBarTopY, downBaseLineY, isDark) {
  const mask = "0, 0, 0";
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  const verticalAlpha = isDark ? 0.38 : 0.42;
  const topEnd = Math.min(H, Math.max(54, upBarTopY + 6));
  fillEasedVignette(ctx, 0, 0, 0, topEnd, mask, verticalAlpha, 0, 0, W, topEnd);

  const midStart = upBaseLineY + 2;
  const midEnd = Math.min(H, Math.max(downHeaderY + 26, downBarTopY + 4));
  fillEasedVignette(ctx, 0, midStart, 0, midEnd, mask, verticalAlpha, 0, midStart, W, Math.max(0, midEnd - midStart));

  const bottomStart = Math.min(H - 2, downBaseLineY + 2);
  fillEasedVignette(ctx, 0, H, 0, bottomStart, mask, verticalAlpha, 0, bottomStart, W, H - bottomStart);

  const rightWidth = Math.min(50, W * 0.22);
  fillEasedVignette(ctx, W, 0, W - rightWidth, 0, mask, isDark ? 0.28 : 0.30, W - rightWidth, 0, rightWidth, H);

  const leftWidth = Math.min(22, W * 0.09);
  fillEasedVignette(ctx, 0, 0, leftWidth, 0, mask, isDark ? 0.18 : 0.20, 0, 0, leftWidth, H);
  ctx.restore();
}

// Smooth optical edge vignettes over detail chart outer ticks + downward separator at gapRowY.
function fadeDetailSlats(ctx, W, H, topEnd, bottomStart, isDark, midBand = null) {
  const mask = "0, 0, 0";
  ctx.save();
  ctx.globalCompositeOperation = "destination-out";
  fillEasedVignette(ctx, 0, 0, 0, topEnd, mask, isDark ? 0.38 : 0.42, 0, 0, W, topEnd);
  if (midBand && midBand.end > midBand.start) {
    const midScale = midBand.alphaScale ?? 1;
    if (midScale > 0.005) {
      fillEasedVignette(ctx, 0, midBand.start, 0, midBand.end, mask, (isDark ? 0.38 : 0.40) * midScale, 0, midBand.start, W, midBand.end - midBand.start);
    }
  }
  const leftWidth = Math.min(22, W * 0.08);
  fillEasedVignette(ctx, 0, 0, leftWidth, 0, mask, isDark ? 0.20 : 0.22, 0, 0, leftWidth, H);
  fillEasedVignette(ctx, 0, H, 0, bottomStart, mask, isDark ? 0.36 : 0.40, 0, bottomStart, W, H - bottomStart);
  const rightWidth = Math.min(54, W * 0.2);
  fillEasedVignette(ctx, W, 0, W - rightWidth, 0, mask, isDark ? 0.36 : 0.40, W - rightWidth, 0, rightWidth, H);
  ctx.restore();
}

function liveNetworkWindowForLayout(chartWidth, isOverview = false) {
  // Split views lay out their single overview column at the hero stage's
  // content width (the glass panel has only painted borders). The stage stays
  // in layout on either tab and includes the actual main padding/safe areas.
  if (state.mobileAppMode && !state.settings.mobile_overview_inline) {
    return liveNetworkWindowSize(document.getElementById("hero-stage").clientWidth);
  }
  const overviewWidth = isOverview ? chartWidth : document.getElementById("network-traffic-cell")?.offsetWidth;
  return liveNetworkWindowSize(overviewWidth || chartWidth);
}

function updateLiveNetworkHit(canvas, meta, hover) {
  let kind = null;
  let col = -1;
  if (meta && hover.clientX !== null && document.elementFromPoint(hover.clientX, hover.clientY) === canvas) {
    const rect = canvas.getBoundingClientRect();
    const x = (hover.clientX - rect.left) * meta.rectW / rect.width;
    const y = (hover.clientY - rect.top) * meta.rectH / rect.height;
    const c = Math.floor((x - meta.hitOriginX) / meta.pitchX);
    const row = Math.floor((y - meta.originY) / meta.pitchY);
    if (c >= 0 && c < meta.plotCols) {
      if (row >= 0 && row <= meta.upBaseRow) kind = "up";
      else if (row > meta.splitRow && row <= meta.downBaseRow) kind = "down";
      if (kind) col = c;
    }
  }
  const changed = kind !== hover.kind || col !== hover.col;
  hover.kind = kind;
  hover.col = col;
  return changed;
}

function bindLiveNetworkHover(canvas, hover, getMeta, draw) {
  canvas.addEventListener("mousemove", ({ clientX, clientY }) => {
    hover.clientX = clientX;
    hover.clientY = clientY;
    if (updateLiveNetworkHit(canvas, getMeta(), hover)) draw();
  });
  canvas.addEventListener("mouseleave", () => {
    hover.clientX = null;
    if (hover.kind) draw();
  });
}

function showLiveNetworkTip(id, meta, { kind, col }) {
  const tip = document.getElementById(id);
  if (!kind) {
    tip.classList.add("hidden");
    return;
  }
  const isUp = kind === "up";
  const val = isUp ? meta.upSamples[col] : meta.downSamples[col];
  const ts = isUp ? meta.upTimes[col] : meta.downTimes[col];
  const text = `${ts || "—"} · ${isUp ? "↑" : "↓"} ${val === null ? "—" : formatRate(val)}`;
  if (tip.textContent !== text) tip.textContent = text;
  tip.classList.remove("hidden");
  const tipW = tip.offsetWidth;
  const barCenterX = meta.originX + col * meta.pitchX + meta.slatW * 0.5;
  const preferredLeft = barCenterX > meta.rectW * 0.58 ? barCenterX - tipW - 6 : barCenterX + 6;
  tip.style.left = `${Math.round(Math.max(8, Math.min(meta.rectW - tipW - 8, preferredLeft)))}px`;
  tip.style.top = isUp
    ? `${Math.max(46, Math.round(meta.upBarTopY - 4))}px`
    : `${Math.max(meta.downHeaderY + 20, Math.round(meta.downBarTopY - 4))}px`;
}

function drawNetSlatsChartCanvas() {
  const canvas = document.getElementById("net-slats-canvas");
  const cell = document.getElementById("network-traffic-cell");
  if (!canvas || !cell) return;

  // Use layout dimensions so the canvas grid stays aligned with the chart ticks.
  const W = cell.offsetWidth;
  const H = cell.offsetHeight;
  if (W < 10 || H < 10) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetPixelW = Math.round(W * dpr);
  const targetPixelH = Math.round(H * dpr);
  if (canvas.width !== targetPixelW) canvas.width = targetPixelW;
  if (canvas.height !== targetPixelH) canvas.height = targetPixelH;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // Unified square finer Micro Slats synced 1:1 with Load History & Ping Latency
  const slatW = 5.5;
  const slatH = 5.5;
  const gapX = 2.5;
  const gapY = 1.8;
  const roundness = 0.25;
  const cols = Math.max(16, Math.round(W / (slatW + gapX)));
  const pitchX = W / cols;
  const pitchY = slatH + gapY;

  const rows = Math.max(22, Math.ceil((H + gapY) / pitchY) + 1);

  const totalGridH = rows * pitchY - gapY;
  const originX = (pitchX - slatW) * 0.5;
  const originY = (H - totalGridH) * 0.5;
  const radius = Math.max(0.6, roundness * Math.min(slatW * 0.5, slatH * 0.5));

  // Bars strictly above bottom timestamps (reserving >= 25px below Download baseline for timestamps + breathing room)
  const topHeaderEl = document.getElementById("net-top-header");
  const topClearY = topHeaderEl ? topHeaderEl.offsetTop + topHeaderEl.offsetHeight + 4 : 46;
  const downBaseRow = Math.max(
    14,
    Math.min(rows - 2, Math.floor((H - 25 - slatH - originY) / pitchY))
  );
  const downBaseLineY = originY + downBaseRow * pitchY + slatH;

  const upPlotMinY = topClearY + 12;
  const midBudgetPx = 54; // 23px (Upload timestamp + gap) + 19px (Download header) + 12px (Download Y-max)
  const halfPlotPx = Math.max(4 * pitchY, (downBaseLineY - upPlotMinY - midBudgetPx) * 0.5);
  const upBaseRow = Math.max(
    6,
    Math.min(downBaseRow - 8, Math.floor((upPlotMinY + halfPlotPx - slatH - originY) / pitchY))
  );
  const upBaseLineY = originY + upBaseRow * pitchY + slatH;
  const downHeaderY = Math.round(upBaseLineY + 23);
  const downPlotMinY = downHeaderY + 30;
  const splitRow = upBaseRow + 3;

  const upAvailRows = Math.max(4, Math.floor((upBaseLineY - slatH - upPlotMinY) / pitchY) + 1);
  const downAvailRows = Math.max(4, Math.floor((downBaseLineY - slatH - downPlotMinY) / pitchY) + 1);
  const maxBarRows = Math.max(4, Math.min(upAvailRows, downAvailRows));

  const upBarTopY = originY + (upBaseRow - maxBarRows + 1) * pitchY;
  const upBarMidY = originY + (upBaseRow - Math.round(maxBarRows * 0.5) + 1) * pitchY;
  const downBarTopY = originY + (downBaseRow - maxBarRows + 1) * pitchY;
  const downBarMidY = originY + (downBaseRow - Math.round(maxBarRows * 0.5) + 1) * pitchY;

  // Reserve a right-edge optical tick gutter so lit bars never collide with Y-axis tick labels.
  const tickCols = Math.min(5, Math.max(4, Math.ceil(38 / pitchX)));
  const plotCols = Math.max(12, cols - tickCols);
  const guideEndX = Math.max(0, originX + plotCols * pitchX - gapX + 4);

  const { upSamples, downSamples, upTimes, downTimes, startLabel, endLabel, upMax, downMax } =
    sampleLiveNetworkWindow(netTelemetry.frames, liveNetworkWindowForLayout(W, true), plotCols);

  netUnifiedMeta = {
    cols,
    plotCols,
    rows,
    upBaseRow,
    downBaseRow,
    splitRow,
    originX,
    originY,
    pitchX,
    pitchY,
    slatW,
    upSamples,
    downSamples,
    upTimes,
    downTimes,
    upBarTopY,
    downBarTopY,
    downHeaderY,
    rectW: W,
    rectH: H,
    hitOriginX: originX,
  };
  updateLiveNetworkHit(canvas, netUnifiedMeta, netUnifiedHover);

  const isDark = state.theme === "dark";
  const grid = SLAT_GRID[state.theme];
  const baseRgb = grid.rgb;
  const gridRgb = baseRgb.join(", ");
  const glintRgb = grid.glint;
  const rimColor = isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(255, 255, 255, 0.44)";

  for (let c = 0; c < cols; c++) {
    const inPlot = c < plotCols;
    const upVal = inPlot ? upSamples[c] : null;
    const downVal = inPlot ? downSamples[c] : null;
    const upNorm = Math.max(0.08, Math.min(1, upVal / upMax));
    const downNorm = Math.max(0.08, Math.min(1, downVal / downMax));
    const upLitCount = upVal > 0 ? Math.max(1, Math.round(upNorm * maxBarRows)) : 0;
    const downLitCount = downVal > 0 ? Math.max(1, Math.round(downNorm * maxBarRows)) : 0;
    const upTopLitRow = upBaseRow - upLitCount + 1;
    const downTopLitRow = downBaseRow - downLitCount + 1;

    const isLatest = inPlot && c === plotCols - 1;
    const isUpHovered = inPlot && netUnifiedHover.kind === "up" && netUnifiedHover.col === c;
    const isDownHovered = inPlot && netUnifiedHover.kind === "down" && netUnifiedHover.col === c;

    for (let r = 0; r < rows; r++) {
      const isUpHalf = r < splitRow;
      const isUpBar = inPlot && r <= upBaseRow && r >= upTopLitRow;
      const isDownBar = inPlot && r > splitRow && r <= downBaseRow && r >= downTopLitRow;
      const isLit = isUpBar || isDownBar;
      const topLitRow = isUpHalf ? upTopLitRow : downTopLitRow;
      const isHovered = isUpHalf ? (r <= upBaseRow && isUpHovered) : (r > splitRow && r <= downBaseRow && isDownHovered);

      const x = originX + c * pitchX;
      const y = originY + r * pitchY;
      const cx = x + slatW * 0.5;
      const cy = y + slatH * 0.5;

      const { light, tint } = computeSlatWave(cx, cy, W, H);
      drawSlatRoundRect(ctx, x, y, slatW, slatH, radius);

      // Smooth outer tick/edge attenuation shared with Detail chart
      const rightTickFade = 0.66 + 0.34 * sgSmoothstep(W - 2, W - 44, cx);
      const leftEdgeFade = 0.78 + 0.22 * sgSmoothstep(2, 22, cx);
      const xBottomFade = isUpHalf
        ? 0.30 + 0.70 * sgSmoothstep(upBaseLineY + 6, upBaseLineY - 2, cy)
        : 0.28 + 0.72 * sgSmoothstep(H - 2, downBaseLineY - 2, cy);

      if (isLit) {
        const isCrest = r === topLitRow;
        const cr = Math.round(baseRgb[0] + (glintRgb[0] - baseRgb[0]) * tint);
        const cg = Math.round(baseRgb[1] + (glintRgb[1] - baseRgb[1]) * tint);
        const cb = Math.round(baseRgb[2] + (glintRgb[2] - baseRgb[2]) * tint);
        const boost = isHovered ? 0.18 : isLatest ? 0.06 : 0;
        const litEdgeAtten = isHovered
          ? 1
          : (0.84 + 0.16 * rightTickFade) * (0.92 + 0.08 * leftEdgeFade);
        const baseAlpha = isCrest ? (isDark ? 0.72 : 0.68) : (isDark ? 0.42 + light * 0.22 : 0.36 + light * 0.22);
        const alpha = Math.min(0.88, (baseAlpha + boost) * litEdgeAtten).toFixed(3);
        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
        ctx.fill();

        if (isCrest) {
          ctx.fillStyle = rimColor;
          ctx.fillRect(x + radius, y, Math.max(1, slatW - radius * 2), 1);
        }
      } else {
        let textDim = 1;
        if (isUpHalf) {
          const topFade = sgSmoothstep(8, Math.max(54, upBarTopY + 6), cy);
          textDim = (0.28 + 0.72 * topFade) * rightTickFade * leftEdgeFade * xBottomFade;
        } else {
          const downFade = sgSmoothstep(downHeaderY - 4, Math.max(downHeaderY + 32, downBarTopY + 6), cy);
          textDim = (0.28 + 0.72 * downFade) * rightTickFade * leftEdgeFade * xBottomFade;
        }
        const hoverBoost = ((isUpHalf && r <= upBaseRow) || (!isUpHalf && r > splitRow && r <= downBaseRow)) && isHovered ? 1.8 : 1;
        const alpha = (grid.alpha * textDim * hoverBoost).toFixed(4);
        ctx.fillStyle = `rgba(${gridRgb}, ${alpha})`;
        ctx.fill();
      }
    }
  }

  fadeNetworkSlats(ctx, W, H, upBarTopY, upBaseLineY, downHeaderY, downBarTopY, downBaseLineY, isDark);

  ctx.save();
  ctx.strokeStyle = grid.guide;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  [upBarTopY, upBarMidY, upBaseLineY, downBarTopY, downBarMidY, downBaseLineY].forEach((gy) => {
    const yLine = Math.round(gy) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, yLine);
    ctx.lineTo(guideEndX, yLine);
    ctx.stroke();
  });
  ctx.restore();

  const upYMaxRow = document.getElementById("net-up-ymax-row");
  const upYMidRow = document.getElementById("net-up-ymid-row");
  const upXRow = document.getElementById("net-up-x-row");
  const safeUpMaxTop = Math.max(topClearY, upBarTopY - 11);
  const safeUpMidTop = Math.max(safeUpMaxTop + 13, upBarMidY - 11);
  if (upYMaxRow) upYMaxRow.style.top = `${safeUpMaxTop}px`;
  if (upYMidRow) upYMidRow.style.top = `${safeUpMidTop}px`;
  const timeRightInset = W - guideEndX;
  positionLiveNetworkTimeRow(upXRow, upBaseLineY, timeRightInset);

  const downHeader = document.getElementById("net-down-header");
  const downYMaxRow = document.getElementById("net-down-ymax-row");
  const downYMidRow = document.getElementById("net-down-ymid-row");
  const downXRow = document.getElementById("net-down-x-row");
  const downClearY = downHeader ? downHeaderY + Math.max(18, downHeader.offsetHeight + 2) : downHeaderY + 18;
  const safeDownMaxTop = Math.max(downClearY, downBarTopY - 11);
  const safeDownMidTop = Math.max(safeDownMaxTop + 13, downBarMidY - 11);
  if (downHeader) downHeader.style.top = `${downHeaderY}px`;
  if (downYMaxRow) downYMaxRow.style.top = `${safeDownMaxTop}px`;
  if (downYMidRow) downYMidRow.style.top = `${safeDownMidTop}px`;
  positionLiveNetworkTimeRow(downXRow, downBaseLineY, timeRightInset);

  const setTxt = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  setTxt("net-up-ymax", fmtRateTick(upMax));
  setTxt("net-up-ymid", fmtRateTick(upMax * 0.5));
  setTxt("net-up-xstart", startLabel);
  setTxt("net-up-xend", endLabel);

  setTxt("net-down-ymax", fmtRateTick(downMax));
  setTxt("net-down-ymid", fmtRateTick(downMax * 0.5));
  setTxt("net-down-xstart", startLabel);
  setTxt("net-down-xend", endLabel);
  showLiveNetworkTip("net-unified-tip", netUnifiedMeta, netUnifiedHover);
}

function renderSummary({ draw = true } = {}) {
  if (!state.settings.show_summary_bar) return;
  const el = document.getElementById("summary-bar");

  const onlineNodes = state.nodes.filter((n) => n.online);
  const totalUp = onlineNodes.reduce((s, n) => s + n.netOut, 0);
  const totalDown = onlineNodes.reduce((s, n) => s + n.netIn, 0);
  const totalTraffic = state.nodes.reduce((s, n) => s + n.totalUpGB + n.totalDownGB, 0);

  const upLabel = state.lang === "zh-CN" ? "上行" : "Upload";
  const downLabel = state.lang === "zh-CN" ? "下行" : "Download";

  if (!document.getElementById("network-traffic-cell")) {
    el.innerHTML = `
      <div id="network-traffic-cell" class="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <canvas id="net-slats-canvas" class="absolute inset-0 block h-full w-full cursor-crosshair" aria-hidden="true"></canvas>

        <div id="net-top-header" class="pointer-events-none relative z-10 flex flex-col gap-1 px-4 pt-3.5">
          <div class="sg-panel-header flex-wrap">
            <h2 class="sg-panel-title shrink-0">
              <svg class="sg-panel-title-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
              <span id="net-title-label" class="sg-panel-text"></span>
            </h2>
            <span class="sg-panel-meta sg-panel-text block mono-num whitespace-nowrap text-[10px] sm:text-[10.5px]" style="color: var(--sg-subtle-fg);"><span id="net-total-label"></span> <strong id="net-total-val" class="font-medium" style="color: var(--foreground);"></strong></span>
          </div>
          <div class="flex items-baseline justify-between gap-2">
            <span id="net-up-label" class="whitespace-nowrap text-[10.5px]" style="color: var(--muted-foreground);"></span>
            <span class="mono-num whitespace-nowrap text-[11.5px] font-semibold"><span id="net-up-rate"></span> <span id="net-up-unit" class="text-[9.5px] font-normal" style="color: var(--sg-subtle-fg);"></span></span>
          </div>
        </div>

        <div id="net-up-ymax-row" class="pointer-events-none absolute inset-x-0 z-10 px-4 text-right mono-num text-[9px] leading-tight" style="color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);">
          <span id="net-up-ymax"></span>
        </div>
        <div id="net-up-ymid-row" class="pointer-events-none absolute inset-x-0 z-10 px-4 text-right mono-num text-[9px] leading-tight" style="color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);">
          <span id="net-up-ymid"></span>
        </div>
        <div id="net-up-x-row" class="pointer-events-none absolute inset-x-0 z-10 flex items-center justify-between pl-4 mono-num text-[9px] leading-none" style="color: var(--sg-subtle-fg); text-shadow: var(--sg-tick-shadow);">
          <span id="net-up-xstart"></span>
          <span id="net-up-xend"></span>
        </div>

        <div id="net-down-header" class="pointer-events-none absolute inset-x-0 z-10 flex items-baseline justify-between gap-2 px-4">
          <span id="net-down-label" class="text-[10.5px]" style="color: var(--muted-foreground);"></span>
          <span class="mono-num text-[11.5px] font-semibold"><span id="net-down-rate"></span> <span id="net-down-unit" class="text-[9.5px] font-normal" style="color: var(--sg-subtle-fg);"></span></span>
        </div>

        <div id="net-down-ymax-row" class="pointer-events-none absolute inset-x-0 z-10 px-4 text-right mono-num text-[9px] leading-tight" style="color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);">
          <span id="net-down-ymax"></span>
        </div>
        <div id="net-down-ymid-row" class="pointer-events-none absolute inset-x-0 z-10 px-4 text-right mono-num text-[9px] leading-tight" style="color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);">
          <span id="net-down-ymid"></span>
        </div>
        <div id="net-down-x-row" class="pointer-events-none absolute inset-x-0 z-10 flex items-center justify-between pl-4 mono-num text-[9px] leading-none" style="color: var(--sg-subtle-fg); text-shadow: var(--sg-tick-shadow);">
          <span id="net-down-xstart"></span>
          <span id="net-down-xend"></span>
        </div>

        <div id="net-unified-tip" class="bg-popover pointer-events-none absolute z-20 hidden rounded-sm px-1.5 py-0.5 mono-num text-[9.5px] whitespace-nowrap"></div>
      </div>
    `;

    bindLiveNetworkHover(document.getElementById("net-slats-canvas"), netUnifiedHover, () => netUnifiedMeta, drawNetSlatsChartCanvas);
  }

  const setTxt = (id, txt) => {
    const node = document.getElementById(id);
    if (node) node.textContent = txt;
  };
  const upParts = formatRateParts(totalUp);
  const downParts = formatRateParts(totalDown);
  setTxt("net-title-label", t("networkTitle"));
  setTxt("net-total-label", t("totalTraffic"));
  setTxt("net-total-val", state.nodes.length ? formatTrafficGB(totalTraffic) : "—");
  setTxt("net-up-label", `↑ ${upLabel}`);
  setTxt("net-up-rate", upParts.value);
  setTxt("net-up-unit", upParts.unit);
  setTxt("net-down-label", `↓ ${downLabel}`);
  setTxt("net-down-rate", downParts.value);
  setTxt("net-down-unit", downParts.unit);

  if (draw) drawNetSlatsChartCanvas();
}

function clampMenuInViewport(rootEl, menuEl, placement = 'bottom-end') {
  if (!menuEl) return;
  if (menuEl.dataset.open === 'true') {
    void positionMenu(rootEl, menuEl, placement, { fixed: state.mobileAppMode });
  }
}

let probeRefreshSpinTimer = 0;

function triggerManualRefresh() {
  const icon = document.getElementById("probe-refresh-icon");
  if (icon) {
    icon.classList.remove("sg-probe-refresh-spin");
    void icon.offsetWidth;
    icon.classList.add("sg-probe-refresh-spin");
    clearTimeout(probeRefreshSpinTimer);
    probeRefreshSpinTimer = setTimeout(() => icon.classList.remove("sg-probe-refresh-spin"), 540);
  }
  if (telemetryCtrl) {
    telemetryCtrl.refreshNow();
  } else if (!state.privateSite && !state.loading && state.connection === "disconnected") {
    void refreshDashboard().catch(() => {});
  }
}

function formatRefreshBadge(seconds, isZh) {
  if (seconds === 0) return isZh ? "已暂停" : "Paused";
  return `${seconds}s`;
}

const ACTION_FEEDBACK_MS = 1800;
const actionCheckIcon = `<svg class="sg-action-icon-check h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`;

function setProbeCustomError(msg = "") {
  const input = document.getElementById("probe-custom-seconds");
  const errEl = document.getElementById("probe-custom-error");
  if (errEl) errEl.textContent = msg;
  if (input) {
    if (msg) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }
}

function parseCustomRefreshSeconds(raw) {
  const seconds = Number(raw);
  return /^\d+$/.test(raw) && Number.isInteger(seconds) && seconds >= MIN_REFRESH_SECONDS && seconds <= MAX_REFRESH_SECONDS
    ? seconds : null;
}

function validateAndApplyCustomSeconds({ focusOnError = false, touch } = {}) {
  const input = document.getElementById("probe-custom-seconds");
  if (!input) return false;
  const raw = input.value.trim();
  const isZh = state.lang === "zh-CN";
  const n = parseCustomRefreshSeconds(raw);
  if (n === null) {
    setProbeCustomError(!raw
      ? (isZh ? `请输入 ${MIN_REFRESH_SECONDS}–${MAX_REFRESH_SECONDS} 之间的整数秒数` : `Enter a whole number between ${MIN_REFRESH_SECONDS} and ${MAX_REFRESH_SECONDS}`)
      : (isZh ? `仅支持 ${MIN_REFRESH_SECONDS}–${MAX_REFRESH_SECONDS} 秒的整数` : `Use an integer between ${MIN_REFRESH_SECONDS} and ${MAX_REFRESH_SECONDS} seconds`));
    if (focusOnError) input.focus();
    showTactileError(input.closest('[data-slot="input-group"]'), touch);
    return false;
  }
  setProbeCustomError("");
  return setRefreshInterval(n);
}

function renderProbeStatus({ syncCustomInput = false } = {}) {
  const root = document.getElementById("probe-status-root");
  const trigger = document.getElementById("probe-status-trigger");
  const menu = document.getElementById("probe-status-menu");
  if (!root || !trigger || !menu) return;

  if (state.privateSite) {
    root.hidden = true;
    state.probeMenuOpen = false;
    trigger.setAttribute("aria-expanded", "false");
    menu.setAttribute("data-open", "false");
    return;
  }
  root.hidden = false;

  const isZh = state.lang === "zh-CN";
  const interval = normalizeRefreshInterval(state.settings.refresh_interval, DEFAULT_REFRESH_SECONDS);
  const total = state.nodes.length;
  let online = 0;
  let highLoad = 0;
  let offline = 0;
  for (const n of state.nodes) {
    if (n.online === true) {
      online++;
      if (n.cpu >= 88) highLoad++;
    } else if (n.online === false) {
      offline++;
    }
  }

  const conn = state.connection;
  const isDisconnected = conn === "disconnected" || conn === "stale";
  const isConnecting = conn === "connecting" && interval !== 0;
  const isPaused = conn === "paused" || interval === 0;

  let dotColor = "var(--sg-success)";
  let pulse = false;
  let summaryHtml = "";
  let rateText = formatRefreshBadge(interval, isZh);
  let showRate = true;
  let menuTitle = "";

  if (isDisconnected) {
    dotColor = "var(--sg-danger)";
    summaryHtml = isZh
      ? `<span class="sg-probe-compact">中断</span><span class="sg-probe-verbose">连接中断</span>`
      : `<span class="sg-probe-compact">Offline</span><span class="sg-probe-verbose">Disconnected</span>`;
    showRate = false;
    menuTitle = isZh ? "遥测连接中断" : "Telemetry Disconnected";
  } else if (isConnecting) {
    dotColor = "var(--sg-warn)";
    pulse = true;
    summaryHtml = isZh ? "连接中…" : "Connecting…";
    showRate = false;
    menuTitle = isZh ? "正在连接探针…" : "Connecting…";
  } else if (isPaused) {
    dotColor = "var(--sg-subtle-fg)";
    summaryHtml = total > 0
      ? `${online}/${total}<span class="sg-probe-verbose">${isZh ? " 在线" : " online"}</span>`
      : (isZh ? "已暂停" : "Paused");
    showRate = total > 0;
    menuTitle = isZh ? "实时刷新已暂停" : "Live Refresh Paused";
  } else {
    dotColor = total === 0
      ? "var(--sg-subtle-fg)"
      : online === 0
        ? "var(--sg-danger)"
        : online < total
          ? "var(--sg-warn)"
          : "var(--sg-success)";
    pulse = total > 0 && online > 0;
    summaryHtml = `<span class="mono-num">${online}/${total}</span><span class="sg-probe-verbose">${isZh ? " 在线" : " online"}</span>`;
    menuTitle = isZh ? "实时遥测在线" : "Live Telemetry";
  }

  const dotEl = document.getElementById("probe-status-dot");
  const summaryEl = document.getElementById("probe-status-summary");
  const rateEl = document.getElementById("probe-status-rate");
  if (dotEl) {
    dotEl.style.background = dotColor;
    dotEl.dataset.pulse = String(pulse);
  }
  let pillLayoutChanged = false;
  if (summaryEl && summaryEl.innerHTML !== summaryHtml) {
    summaryEl.innerHTML = summaryHtml;
    pillLayoutChanged = true;
  }
  if (rateEl) {
    const nextRateHidden = !showRate;
    if (rateEl.hidden !== nextRateHidden) {
      rateEl.hidden = nextRateHidden;
      pillLayoutChanged = true;
    }
    if (rateEl.textContent !== rateText) {
      rateEl.textContent = rateText;
      pillLayoutChanged = true;
    }
  }

  const triggerLabel = isZh
    ? `探针状态：${menuTitle}，${online}/${total} 在线，刷新频率 ${rateText}`
    : `Probe status: ${menuTitle}, ${online}/${total} online, refresh ${rateText}`;
  trigger.setAttribute("aria-label", triggerLabel);
  syncInlinePopover(trigger, menu, state.probeMenuOpen, menu.contains(document.activeElement));

  if (menu.dataset.langSig !== state.lang) {
    menu.dataset.langSig = state.lang;
    menu.innerHTML = `
      <div class="flex items-center justify-between gap-2 pb-2.5">
        <div class="flex min-w-0 items-center gap-2">
          <h2 id="probe-menu-title" class="flex min-w-0 items-center gap-1.5 text-xs font-semibold tracking-tight" style="color: var(--foreground);">
            <span id="probe-menu-dot" class="sg-probe-dot h-[6px] w-[6px] shrink-0 rounded-[1.5px]" aria-hidden="true"></span>
            <span id="probe-menu-title-text" class="truncate"></span>
          </h2>
          <span id="probe-last-sync" class="mono-num shrink-0 text-[11px]" style="color: var(--muted-foreground);">—</span>
        </div>
        ${renderTactileControl(`<button id="probe-refresh-now" type="button" data-tactile="tap" data-slot="button" data-variant="ghost" class="rounded-lg cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-6 shrink-0 items-center gap-1 px-1.5 text-[11px] font-medium">
          <svg id="probe-refresh-icon" aria-hidden="true" class="h-3 w-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>
          <span>${isZh ? "立即刷新" : "Refresh"}</span>
        </button>`)}
      </div>

      <div class="sg-probe-summary-well flex items-center justify-between gap-2 px-2.5 py-2 text-[11px]">
        <span class="inline-flex items-center gap-1.5 whitespace-nowrap" style="color: var(--muted-foreground);">
          <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style="background: var(--sg-success);"></span>
          <span>${t("online")}</span>
          <span id="probe-count-online" class="mono-num font-semibold" style="color: var(--foreground);">0</span>
        </span>
        <span class="inline-flex items-center gap-1.5 whitespace-nowrap" style="color: var(--muted-foreground);">
          <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style="background: var(--sg-warn);"></span>
          <span>${t("highLoad")}</span>
          <span id="probe-count-high" class="mono-num font-semibold" style="color: var(--foreground);">0</span>
        </span>
        <span class="inline-flex items-center gap-1.5 whitespace-nowrap" style="color: var(--muted-foreground);">
          <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style="background: var(--sg-danger);"></span>
          <span>${t("offline")}</span>
          <span id="probe-count-offline" class="mono-num font-semibold" style="color: var(--foreground);">0</span>
        </span>
      </div>

      <div class="mt-3 space-y-2">
        <div class="flex items-center justify-between gap-2">
          <span id="probe-interval-label" class="text-[11px] font-medium" style="color: var(--muted-foreground);">${isZh ? "刷新频率" : "Refresh Interval"}</span>
          <span id="probe-interval-current" class="mono-num text-[11px] font-medium" style="color: var(--foreground);"></span>
        </div>
        ${renderSegmentedTabs({
          ariaLabelledBy: "probe-interval-label",
          listClass: "flex h-8 w-full",
          attr: "data-probe-interval",
          fullWidth: true,
          options: [
            ["1", "1s"],
            ["2", "2s"],
            ["5", "5s"],
            ["10", "10s"],
            ["0", isZh ? "暂停" : "Pause"],
          ],
        })}

        <form id="probe-custom-refresh-form" novalidate class="space-y-1.5 pt-0.5">
          <label for="probe-custom-seconds" class="block text-[11px]" style="color: var(--muted-foreground);">${isZh ? "自定义秒数（1–60 秒）" : "Custom seconds (1–60s)"}</label>
          <div class="flex items-center gap-1.5">
            <div data-slot="input-group" class="rounded-lg border transition-colors flex h-8 flex-1 items-center gap-1.5 px-2.5">
              <input id="probe-custom-seconds" name="seconds" type="text" inputmode="numeric" pattern="[0-9]*" maxlength="2" autocomplete="off" autocorrect="off" autocapitalize="none" spellcheck="false" enterkeyhint="done" aria-describedby="probe-custom-error" placeholder="1–60" data-slot="input-group-control" class="mono-num w-full min-w-0 bg-transparent text-xs outline-none placeholder:text-muted-foreground" />
            </div>
            ${renderTactileControl(`<button id="probe-custom-apply" type="submit" data-tactile="error" data-slot="button" data-variant="outline" class="sg-probe-apply rounded-lg cursor-pointer transition-colors disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) border border-transparent inline-grid h-8 shrink-0 place-items-center px-2.5 text-[11px] font-medium">
              <span class="sg-probe-apply-label">${isZh ? "应用" : "Apply"}</span>
              <span class="sg-action-icon-stack" aria-hidden="true">${actionCheckIcon}</span>
            </button>`)}
          </div>
          <p id="probe-custom-error" role="status" aria-live="polite" class="empty:hidden text-[11px]" style="color: var(--sg-danger);"></p>
          <p id="probe-custom-success" role="status" class="sr-only"></p>
        </form>
      </div>
    `;

    const customForm = menu.querySelector("#probe-custom-refresh-form");
    const customInput = menu.querySelector("#probe-custom-seconds");
    const customApply = menu.querySelector("#probe-custom-apply");
    const customStatus = menu.querySelector("#probe-custom-success");
    let customFeedbackTimer;
    let lastAppliedMessage = "";
    const resetCustomFeedback = () => {
      clearTimeout(customFeedbackTimer);
      customApply.removeAttribute("data-applied");
      customStatus.textContent = "";
    };

    menu.querySelector("#probe-refresh-now")?.addEventListener("click", (e) => {
      e.stopPropagation();
      triggerManualRefresh();
    });
    menu.querySelectorAll("[data-probe-interval]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const sec = Number(btn.getAttribute("data-probe-interval"));
        resetCustomFeedback();
        setProbeCustomError("");
        setRefreshInterval(sec);
        const input = document.getElementById("probe-custom-seconds");
        if (input && REFRESH_PRESET_SECONDS.includes(sec)) input.value = "";
      });
    });
    // Only a valid tap can activate the native switch. Submission handles
    // validation and focus after that click, or with no switch on failure.
    bindNativeTactileControl(customApply, () =>
      parseCustomRefreshSeconds(customInput.value.trim()) !== null);
    customInput.addEventListener("input", () => {
      resetCustomFeedback();
      setProbeCustomError("");
    });
    customInput.addEventListener("blur", () => {
      const val = customInput.value.trim();
      if (!val) {
        setProbeCustomError("");
        return;
      }
      if (parseCustomRefreshSeconds(val) === null) {
        setProbeCustomError(state.lang === "zh-CN"
          ? `仅支持 ${MIN_REFRESH_SECONDS}–${MAX_REFRESH_SECONDS} 秒的整数`
          : `Use an integer between ${MIN_REFRESH_SECONDS} and ${MAX_REFRESH_SECONDS} seconds`);
      }
    });
    customForm.addEventListener("submit", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const wasApplied = customApply.hasAttribute("data-applied");
      resetCustomFeedback();
      const touch = tactileActivation(e.submitter);
      if (!validateAndApplyCustomSeconds({ focusOnError: true, touch })) return;
      if (touch) vibrateTap();
      if (wasApplied) void customApply.offsetWidth;
      customApply.setAttribute("data-applied", "");
      let message = isZh ? "刷新频率已应用" : "Refresh interval applied";
      if (message === lastAppliedMessage) message += "\u00A0";
      customStatus.textContent = lastAppliedMessage = message;
      customFeedbackTimer = setTimeout(resetCustomFeedback, ACTION_FEEDBACK_MS);
    });
  }

  // Patch live values in-place so telemetry ticks never disrupt typing or focus
  const menuDot = document.getElementById("probe-menu-dot");
  if (menuDot) {
    menuDot.style.background = dotColor;
    menuDot.dataset.pulse = String(pulse);
  }
  const menuTitleEl = document.getElementById("probe-menu-title-text");
  if (menuTitleEl && menuTitleEl.textContent !== menuTitle) menuTitleEl.textContent = menuTitle;
  const setCount = (id, val) => {
    const el = document.getElementById(id);
    if (el && el.textContent !== val) el.textContent = val;
  };
  setCount("probe-count-online", String(online));
  setCount("probe-count-high", String(highLoad));
  setCount("probe-count-offline", String(offline));
  setCount("probe-last-sync", state.lastSyncAt ? fmtClock(state.lastSyncAt) : "—");
  const isCustomInterval = interval > 0 && !REFRESH_PRESET_SECONDS.includes(interval);
  const currentIntervalLabel = isCustomInterval
    ? (isZh ? `自定义 ${interval}s` : `Custom ${interval}s`)
    : formatRefreshBadge(interval, isZh);
  setCount("probe-interval-current", currentIntervalLabel);

  menu.querySelectorAll("[data-probe-interval]").forEach((btn) => {
    const active = Number(btn.getAttribute("data-probe-interval")) === interval;
    btn.setAttribute("data-active", String(active));
    btn.setAttribute("aria-pressed", String(active));
  });

  const customInput = document.getElementById("probe-custom-seconds");
  if (customInput && (syncCustomInput || document.activeElement !== customInput)) {
    const desired = isCustomInterval ? String(interval) : "";
    if (syncCustomInput && customInput.value !== desired) {
      customInput.value = desired;
      setProbeCustomError("");
    }
  }

  if (state.probeMenuOpen) {
    clampMenuInViewport(root, menu, "bottom-start");
  }
  syncMobileOverlayState();
  if (pillLayoutChanged) scheduleNavbarFit();
}

function syncInlinePopover(trigger, menu, open, restoreFocus) {
  trigger.setAttribute("aria-expanded", String(open));
  menu.setAttribute("data-open", String(open));
  menu.inert = !open;
  if (!open && restoreFocus) trigger.focus({ preventScroll: true });
}

function focusInlinePopoverOnKeyboard(event, open, item) {
  if (state.mobileAppMode && open && event.detail === 0) item?.focus({ preventScroll: true });
}

let lastSortMenuSig = "";

function renderSortSelect({ restoreFocus = false } = {}) {
  const currentOpt = SORT_OPTIONS.find((o) => o.value === state.sortBy) || SORT_OPTIONS[0];
  const iconEl = document.getElementById("sort-select-icon");
  if (iconEl) iconEl.innerHTML = currentOpt.icon;
  document.getElementById("sort-select-label").textContent = t(currentOpt.key);

  const trigger = document.getElementById("sort-select-trigger");
  const menu = document.getElementById("sort-select-menu");
  syncInlinePopover(trigger, menu, state.sortMenuOpen, restoreFocus);
  menu.setAttribute("aria-label", t("sortLabel"));

  const sig = state.lang;
  if (lastSortMenuSig !== sig) {
    lastSortMenuSig = sig;
    menu.innerHTML = `
      ${SORT_OPTIONS.map((opt) => `
      <button type="button" role="option" data-slot="select-item" data-sort-val="${opt.value}" class="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) rounded-sm hover:bg-accent focus-visible:bg-accent flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left" style="color: var(--foreground);">
        <span class="inline-flex items-center gap-2">
          <span data-sort-icon class="inline-flex items-center">${opt.icon}</span>
          <span>${t(opt.key)}</span>
        </span>
        <svg data-sort-check class="h-3.5 w-3.5 shrink-0 transition-opacity duration-150" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
      </button>
    `).join("")}`;

    menu.querySelectorAll("[data-sort-val]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        state.sortBy = btn.getAttribute("data-sort-val");
        state.sortMenuOpen = false;
        renderSortSelect({ restoreFocus: e.detail === 0 });
        renderNodes();
      });
    });
  }

  menu.querySelectorAll("[data-sort-val]").forEach((btn) => {
    const selected = btn.getAttribute("data-sort-val") === state.sortBy;
    btn.setAttribute("aria-selected", String(selected));
    if (state.mobileAppMode) btn.tabIndex = selected ? 0 : -1;
    else btn.removeAttribute("tabindex");
    btn.classList.toggle("glass-chosen", selected);
    const ic = btn.querySelector("[data-sort-icon]");
    if (ic) ic.style.color = selected ? "var(--foreground)" : "var(--muted-foreground)";
    const ck = btn.querySelector("[data-sort-check]");
    if (ck) ck.style.opacity = selected ? "1" : "0";
  });

  if (state.sortMenuOpen) {
    clampMenuInViewport(document.getElementById("sort-select-root"), menu);
  }
  syncMobileOverlayState();
}

const VIEW_OPTION_ICONS = {
  show_offline_first: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`,
  show_total_traffic: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/><path d="m21 16-4 4-4-4"/><path d="M17 20V4"/></svg>`,
  show_traffic_bar: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8h7v8H6a4 4 0 0 1 0-8Z" fill="currentColor" stroke="none"/><rect x="2" y="8" width="20" height="8" rx="4"/></svg>`,
  show_tags: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".75" fill="currentColor"/></svg>`,
  show_load_temp: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z"/></svg>`,
  show_pricing: `<svg class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/></svg>`,
};

let lastViewOptionsSig = "";

function renderViewOptionsMenu({ restoreFocus = false } = {}) {
  const trigger = document.getElementById("btn-view-options");
  const menu = document.getElementById("view-options-menu");
  if (!trigger || !menu) return;

  const isCard = state.settings.view === "card";
  const en = state.lang === "en";
  syncInlinePopover(trigger, menu, state.viewOptionsOpen, restoreFocus);

  const sig = `${state.settings.view}|${state.lang}|${state.loggedIn}`;
  if (lastViewOptionsSig !== sig) {
    lastViewOptionsSig = sig;
    const rawFields = isCard
      ? [
          { key: "show_offline_first", label: en ? "Pin Offline First" : "离线节点置顶" },
          { key: "show_total_traffic", label: en ? "Cumulative Traffic" : "节点累计流量", sub: en ? "Up / Down" : "↑ 上行 / ↓ 下行" },
          { key: "show_pricing", label: en ? "Billing & Expiry" : "费用与到期时间" },
          { key: "show_traffic_bar", label: en ? "Monthly Quota Bar" : "月流量配额进度条" },
          { key: "show_tags", label: en ? "Node Tags" : "节点标签" },
          { key: "show_load_temp", label: en ? "Load & Temp" : "Load 负载与温度" },
        ]
      : [
          { key: "show_offline_first", label: en ? "Pin Offline First" : "离线节点置顶" },
          { key: "show_total_traffic", label: en ? "Cumulative Traffic" : "累计流量列", sub: en ? "Up / Down" : "↑ 上行 / ↓ 下行" },
          { key: "show_pricing", label: en ? "Billing Info" : "费用与到期时间" },
          { key: "show_traffic_bar", label: en ? "Monthly Quota" : "月流量配额进度条" },
          { key: "show_tags", label: en ? "Node Tags" : "节点标签" },
          { key: "show_load_temp", label: en ? "Load & Temp" : "Load 负载与温度" },
        ];
    const fields = state.loggedIn ? rawFields : rawFields.filter((f) => f.key !== "show_pricing");

    const headerTitle = isCard
      ? (en ? "Card Display" : "卡片显示项")
      : (en ? "Table Columns" : "列表显示项");

    menu.innerHTML = `
      <div class="mb-2.5 flex items-center">
        <span class="text-[11px] font-semibold tracking-tight" style="color: var(--foreground);">${headerTitle}</span>
      </div>
      <div class="space-y-1">
        ${fields.map((f) => {
          const icon = VIEW_OPTION_ICONS[f.key] || "";
          return `
            <div class="sg-vo-row flex items-center justify-between gap-2.5 rounded-sm px-2 py-1.5 transition-colors hover:bg-[var(--hover-faint)]">
              <div class="flex min-w-0 items-center gap-2">
                <span data-vo-icon="${f.key}" class="inline-flex shrink-0 items-center transition-colors duration-150">${icon}</span>
                <div class="min-w-0">
                  <div id="vo-label-${f.key}" class="truncate text-xs" style="color: var(--foreground);">${f.label}</div>
                  ${f.key === "show_tags" ? `<div id="vo-tags-unavailable" hidden class="text-[10px] text-muted-foreground">${en ? "No servers have tags" : "暂无带标签的服务器"}</div>` : ""}
                  ${f.sub ? `<div class="mono-num truncate text-[10px]" style="color: var(--sg-subtle-fg);">${f.sub}</div>` : ""}
                </div>
              </div>
              ${renderTactileControl(`<button type="button" role="switch" data-tactile="tap" data-slot="switch" data-vo-sw="${f.key}" aria-labelledby="vo-label-${f.key}" class="shrink-0 bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)">
                <span data-slot="switch-thumb"></span>
              </button>`)}
            </div>
          `;
        }).join("")}
      </div>
    `;

    menu.querySelectorAll("[data-vo-sw]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const k = btn.getAttribute("data-vo-sw");
        const next = !state.settings[k];
        const changes = { [k]: next };
        // Enabling either item also enables its companion when available.
        if (next) {
          if (k === "show_tags") changes.show_load_temp = true;
          else if (k === "show_load_temp" && !menu.querySelector('[data-vo-sw="show_tags"]').disabled) changes.show_tags = true;
        }
        setDisplayPreferences(changes);
      });
    });
  }

  // Patch switches in-place so CSS thumb transitions run smoothly
  const hasNodeTags = state.nodes.some((node) => node.tags.length > 0);
  menu.querySelector("#vo-tags-unavailable").hidden = hasNodeTags;
  menu.querySelectorAll("[data-vo-sw]").forEach((btn) => {
    const k = btn.getAttribute("data-vo-sw");
    btn.disabled = k === "show_tags" && !hasNodeTags;
    if (btn.disabled) btn.setAttribute("aria-describedby", "vo-tags-unavailable");
    else btn.removeAttribute("aria-describedby");
    const checked = !btn.disabled && Boolean(state.settings[k]);
    btn.setAttribute("aria-checked", String(checked));
    btn.toggleAttribute("data-checked", checked);
    const ic = menu.querySelector(`[data-vo-icon="${k}"]`);
    if (ic) ic.style.color = checked ? "var(--foreground)" : "var(--muted-foreground)";
  });

  // Keep #view-options-menu strictly within viewport (left >= 12px and right <= vw - 12px)
  if (state.viewOptionsOpen) {
    clampMenuInViewport(document.getElementById("view-tabs-root"), menu);
  }
  syncMobileOverlayState();
}

async function setDrawerOpen(open, invoker) {
  if (state.drawerOpen === open) return;
  state.drawerOpen = open;
  const drawer = managedDrawerEl;
  document.getElementById("btn-managed").setAttribute("aria-expanded", String(open));
  document.getElementById("dock-btn-managed")?.setAttribute("data-active", String(open));
  syncMobileOverlayState();

  if (open && state.loggedIn) renderPinnedNodesDrawer();
  if (open) {
    if (!drawer.open) {
      drawer.setAttribute("data-open", "false");
      openNativeSheetDialog(drawer, invoker);
      requestAnimationFrame(() => {
        loaderPreviewController?.redrawAll();
        requestAnimationFrame(() => {
          if (state.drawerOpen && drawer.open) {
            drawer.setAttribute("data-open", "true");
          }
        });
      });
    } else {
      drawer.setAttribute("data-open", "true");
      loaderPreviewController?.redrawAll();
    }
    return;
  }
  drawer.setAttribute("data-open", "false");
  // Keep the dialog modal until its panel and backdrop have finished leaving.
  const transitions = drawer.getAnimations({ subtree: true }).filter(({ effect }) =>
    effect.target === managedDrawerPanelEl || effect.target === drawer
  );
  await Promise.allSettled(transitions.map((transition) => transition.finished));
  if (!state.drawerOpen && drawer.open) drawer.close();
}

function togglePinnedNode(uuid) {
  if (!state.loggedIn) return;
  const list = state.settings.featured_nodes;
  const idx = list.indexOf(uuid);
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(uuid);
  }
  void saveSiteSettings({ featured_nodes: [...list] });
  renderPinnedNodesDrawer();
  renderNodes();
}

function renderPinnedNodesDrawer() {
  const isZh = state.lang === "zh-CN";
  const lbl = document.getElementById("drawer-pinned-label");
  const cntEl = document.getElementById("drawer-pinned-count");
  const clearBtn = document.getElementById("btn-clear-pinned");
  const searchEl = document.getElementById("input-pinned-search");
  const listEl = document.getElementById("pinned-nodes-list");
  const emptyEl = document.getElementById("pinned-nodes-empty");
  if (!listEl) return;

  const pinnedSet = new Set(Array.isArray(state.settings.featured_nodes) ? state.settings.featured_nodes : []);
  if (lbl) lbl.textContent = isZh ? "置顶服务器" : "Pinned Servers";
  if (cntEl) cntEl.textContent = pinnedSet.size > 0 ? String(pinnedSet.size) : "";
  if (clearBtn) {
    clearBtn.textContent = isZh ? "清空" : "Clear";
    clearBtn.disabled = pinnedSet.size === 0;
  }
  if (searchEl) searchEl.placeholder = isZh ? "筛选服务器…" : "Filter servers…";
  if (emptyEl) emptyEl.textContent = isZh ? "无匹配服务器" : "No matching servers";

  const nodeSig = state.nodes.map((n) => n.uuid).join(",");
  if (listEl.dataset.sig !== nodeSig) {
    listEl.dataset.sig = nodeSig;
    listEl.innerHTML = state.nodes.map((n) => `
      <div data-pin-row="${escapeHtml(n.uuid)}" data-tactile-row class="sg-event-row flex cursor-pointer items-center justify-between gap-2.5 rounded-sm px-2 py-1.5">
        <span class="flex min-w-0 flex-1 items-center gap-2">
          ${renderFlagBadge(n.region, "sm")}
          <span class="truncate text-xs" style="color: var(--foreground);">${escapeHtml(n.name)}</span>
        </span>
        <button type="button" role="switch" data-tactile="tap" data-slot="switch" data-pin-sw="${escapeHtml(n.uuid)}" class="shrink-0 bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" aria-label="${escapeHtml(n.name)}">
          <span data-slot="switch-thumb"></span>
        </button>
        ${nativeTactileLabel}
      </div>
    `).join("");

    listEl.querySelectorAll("[data-pin-row]").forEach((row) => {
      row.addEventListener("click", () => {
        if (row.querySelector("[data-pin-sw]").disabled) return;
        togglePinnedNode(row.getAttribute("data-pin-row"));
      });
    });
  }

  const q = (state.pinnedSearch || "").trim().toLowerCase();
  let visibleCount = 0;
  const nodesById = new Map(state.nodes.map(n => [n.uuid, n]));
  for (const row of listEl.querySelectorAll("[data-pin-row]")) {
    const n = nodesById.get(row.dataset.pinRow);
    if (!n) continue;
    const sw = row.querySelector("[data-pin-sw]");
    const checked = pinnedSet.has(n.uuid);
    sw.setAttribute("aria-checked", String(checked));
    sw.toggleAttribute("data-checked", checked);
    const hay = q ? `${n.name} ${n.region} ${n.city} ${formatCityName(n.city)} ${n.group} ${formatNodeGroupsLabel(n)}`.toLowerCase() : "";
    const match = !q || hay.includes(q);
    row.classList.toggle("hidden", !match);
    if (match) visibleCount += 1;
  }
  if (emptyEl) emptyEl.classList.toggle("hidden", visibleCount > 0);
}

const noticeTags = new Set(["a", "strong", "b", "em", "i", "code", "br"]);
const noticeLinkProtocols = new Set(["http:", "https:", "mailto:"]);
let renderedNotice;

function appendNoticeNodes(target, source) {
  for (const node of source.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      target.append(node.data);
      continue;
    }
    if (node.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
    const tag = node.localName;
    if (tag === "script" || tag === "style") continue;

    let clean = target;
    if (tag === "a") {
      const href = node.getAttribute("href")?.trim();
      let url;
      try { if (href) url = new URL(href, `${location.origin}/`); } catch {}
      if (url && noticeLinkProtocols.has(url.protocol)) {
        clean = document.createElement("a");
        clean.href = url.href;
        clean.target = "_blank";
        clean.rel = "noopener noreferrer";
        clean.className = "underline underline-offset-2";
      }
    } else if (noticeTags.has(tag)) {
      clean = document.createElement(tag);
    }
    appendNoticeNodes(clean, node);
    if (clean !== target) target.appendChild(clean);
  }
}

function renderSiteNotice(notice) {
  if (notice === renderedNotice) return;
  renderedNotice = notice;
  const content = document.getElementById("notice-text");
  const hasMarkup = /<(?:\/?[a-z]|[!?])/i.test(notice);
  if (hasMarkup) {
    // Parse in inert template content and insert only newly created, allowlisted nodes.
    const template = document.createElement("template");
    template.innerHTML = notice;
    const fragment = document.createDocumentFragment();
    appendNoticeNodes(fragment, template.content);
    content.replaceChildren(fragment);
  } else {
    content.textContent = notice;
  }
  content.classList.toggle("truncate", !hasMarkup);
  content.classList.toggle("wrap-anywhere", hasMarkup);
  const visible = Boolean(content.textContent.trim());
  const bar = document.getElementById("notice-bar");
  bar.classList.toggle("hidden", !visible);
  bar.classList.toggle("flex", visible);
}

const heroWordmarkCtrl = {
  runId: 0,
  holdTimer: 0,
  rafId: 0,
};

function syncHeroWordmarkControl() {
  const show = Boolean(state.settings.show_hero_wordmark);
  document.getElementById("sg-stage")?.setAttribute("data-hero-wordmark", String(show));
  const wrap = document.getElementById("hero-wordmark-wrap");
  if (wrap) wrap.hidden = !show;
  if (!show) clearHeroWordmarkTimers();

  const sw = document.getElementById("sw-hero-wordmark");
  if (sw) {
    sw.setAttribute("aria-checked", String(show));
    sw.toggleAttribute("data-checked", show);
  }
  const editor = document.getElementById("hero-title-editor");
  if (editor) {
    editor.classList.toggle("hidden", !state.loggedIn);
    editor.classList.toggle("flex", state.loggedIn);
    editor.classList.toggle("pointer-events-none", !show);
    editor.classList.toggle("opacity-45", !show);
    editor.inert = !show;
  }
}

function syncOverviewMergeLabel() {
  const el = document.getElementById("drawer-overview-merge-label");
  if (!el) return;
  const isZh = state.lang === "zh-CN";
  const isMobile = Boolean(state.mobileAppMode);
  el.textContent = isMobile
    ? (isZh ? "合并概览与节点" : "Merge Overview & Nodes")
    : (isZh ? "窄屏合并概览" : "Merge Narrow Overview");
  document.getElementById("drawer-overview-merge-icon-narrow")?.classList.toggle("hidden", isMobile);
  document.getElementById("drawer-overview-merge-icon-mobile")?.classList.toggle("hidden", !isMobile);
}

function renderHeader() {
  state.theme = resolveAppearance(state.appearance);
  document.documentElement.lang = state.lang;
  document.documentElement.style.colorScheme = state.theme;
  document.documentElement.classList.toggle("dark", state.theme === "dark");
  document.documentElement.setAttribute("data-density", state.settings.card_density);
  const stage = document.getElementById("sg-stage");
  stage.setAttribute("data-theme", state.theme);
  stage.setAttribute("data-density", state.settings.card_density);
  stage.setAttribute("data-glass", state.settings.reduce_transparency ? "opaque" : "translucent");
  stage.setAttribute("data-private-locked", String(Boolean(state.privateSite && !state.loggedIn)));
  if (globalLoader.isVisible()) {
    globalLoader.setLabel(loaderStageLabel(state.loadingStage));
  }

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.getAttribute("data-i18n"));
  });
  document.getElementById("btn-lang").textContent = state.lang === "zh-CN" ? "中" : "EN";

  const isZh = state.lang === "zh-CN";
  const searchInput = document.getElementById("search-input");
  if (searchInput) {
    searchInput.placeholder = isZh ? "搜索节点、地区、CPU、标签…" : "Search nodes, region, CPU, tags…";
  }
  const themeTitleMap = isZh
    ? { dark: "暗黑模式", light: "明亮模式", system: "跟随系统" }
    : { dark: "Dark mode", light: "Light mode", system: "System theme" };
  document.querySelectorAll("#theme-tabs [data-appearance]").forEach((tab) => {
    const mode = tab.getAttribute("data-appearance");
    if (themeTitleMap[mode]) {
      tab.setAttribute("title", themeTitleMap[mode]);
      tab.setAttribute("aria-label", themeTitleMap[mode]);
    }
  });
  const viewOptBtn = document.getElementById("btn-view-options");
  if (viewOptBtn) {
    const voTitle = isZh ? "显示项设置" : "Display options";
    viewOptBtn.setAttribute("title", voTitle);
    viewOptBtn.setAttribute("aria-label", voTitle);
  }
  const replayBtn = document.getElementById("btn-replay-hero");
  if (replayBtn) {
    replayBtn.textContent = isZh ? "重播入场" : "Replay";
    replayBtn.setAttribute("title", isZh ? "重播顶部标语动画" : "Replay wordmark animation");
  }
  const managedLabel = document.getElementById("btn-managed-label");
  const managedBtn = document.getElementById("btn-managed");
  if (managedLabel) managedLabel.textContent = isZh ? "主题配置" : "Theme";
  if (managedBtn) {
    const titleTxt = isZh ? "主题配置" : "Theme Settings";
    managedBtn.setAttribute("title", titleTxt);
    managedBtn.setAttribute("aria-label", titleTxt);
  }
  const resetDisplayLabel = document.getElementById("btn-reset-display-label");
  if (resetDisplayLabel) resetDisplayLabel.textContent = bilingual("恢复站点默认", "Restore site defaults");

  const authBtn = document.getElementById("btn-auth");
  const adminLink = document.getElementById("btn-admin");
  const authTitle = isZh ? "登录 Komari" : "Sign in to Komari";
  const adminTitle = isZh ? "Komari 管理后台" : "Komari Admin";
  authBtn.hidden = state.loggedIn;
  adminLink.hidden = !state.loggedIn;
  authBtn.title = authTitle;
  adminLink.title = adminTitle;
  authBtn.setAttribute("aria-label", authTitle);
  adminLink.setAttribute("aria-label", adminTitle);
  const setSimpleTxt = (id, txt) => {
    const el = document.getElementById(id);
    if (el) el.textContent = txt;
  };
  setSimpleTxt("btn-auth-label", isZh ? "登录" : "Sign in");
  setSimpleTxt("btn-admin-label", isZh ? "管理后台" : "Admin");
  setSimpleTxt("auth-title", authTitle);
  setSimpleTxt("auth-user-label", isZh ? "用户名" : "Username");
  setSimpleTxt("auth-pass-label", isZh ? "密码" : "Password");
  setSimpleTxt("auth-otp-label", isZh ? "两步验证码" : "Two-factor code");
  setSimpleTxt("btn-auth-cancel", isZh ? "取消" : "Cancel");
  setSimpleTxt("auth-submit-label", isZh ? "登录" : "Sign in");

  // Sync Hero Wordmark visibility switch (all visitors) & custom title editor (logged-in admins only)
  syncHeroWordmarkControl();
  const pinnedField = document.getElementById("pinned-nodes-field");
  if (pinnedField) {
    pinnedField.classList.toggle("hidden", !state.loggedIn);
  }
  if (state.loggedIn && state.drawerOpen) renderPinnedNodesDrawer();

  // Solid Glass Theme Mode Tabs (Dark / Light / System) + Compact Dark/Light Single Toggle
  document.querySelectorAll("#theme-tabs [data-appearance]").forEach((tab) => {
    const active = tab.getAttribute("data-appearance") === state.appearance;
    tab.setAttribute("data-active", String(active));
    tab.setAttribute("aria-selected", String(active));
  });
  const compactThemeBtn = document.getElementById("btn-theme-toggle");
  if (compactThemeBtn) {
    const isDarkNow = state.theme === "dark";
    const toggleLabel = isDarkNow
      ? (isZh ? "切换到明亮模式" : "Switch to light mode")
      : (isZh ? "切换到暗黑模式" : "Switch to dark mode");
    compactThemeBtn.setAttribute("title", toggleLabel);
    compactThemeBtn.setAttribute("aria-label", toggleLabel);
    document.getElementById("theme-toggle-icon-dark")?.classList.toggle("hidden", !isDarkNow);
    document.getElementById("theme-toggle-icon-light")?.classList.toggle("hidden", isDarkNow);
  }

  // Mobile Floating App Dock labels, visibility, and active tab state
  const dockNav = document.getElementById("mobile-dock");
  if (dockNav) {
    const inlineOverview = Boolean(state.settings.mobile_overview_inline);
    dockNav.setAttribute("aria-label", isZh ? "移动导航" : "Mobile navigation");
    setSimpleTxt("dock-label-nodes", inlineOverview ? (isZh ? "主页" : "Home") : (isZh ? "节点" : "Nodes"));
    setSimpleTxt("dock-label-overview", isZh ? "概览" : "Overview");
    setSimpleTxt("dock-label-managed", isZh ? "配置" : "Theme");
    setSimpleTxt("dock-label-auth", isZh ? "登录" : "Sign in");
    setSimpleTxt("dock-label-admin", isZh ? "后台" : "Admin");
    document.getElementById("dock-icon-nodes")?.classList.toggle("hidden", inlineOverview);
    document.getElementById("dock-icon-home")?.classList.toggle("hidden", !inlineOverview);
    const dockAuth = document.getElementById("dock-btn-auth");
    const dockAdmin = document.getElementById("dock-btn-admin");
    if (dockAuth) dockAuth.hidden = state.loggedIn;
    if (dockAdmin) dockAdmin.hidden = !state.loggedIn;
    const dockNodes = document.getElementById("dock-tab-nodes");
    const dockOverview = document.getElementById("dock-tab-overview");
    if (dockNodes) {
      if (inlineOverview || state.mobileTab === "nodes") dockNodes.setAttribute("aria-current", "page");
      else dockNodes.removeAttribute("aria-current");
    }
    if (dockOverview) {
      dockOverview.hidden = !state.hasHero || inlineOverview;
      if (!inlineOverview && state.mobileTab === "overview") dockOverview.setAttribute("aria-current", "page");
      else dockOverview.removeAttribute("aria-current");
    }
    document.getElementById("dock-btn-managed")?.setAttribute("data-active", String(state.drawerOpen));
  }

  // Solid Glass View Switcher Tabs (Card / Table) in Server List Toolbar
  const cardBtn = document.getElementById("btn-view-card");
  const tableBtn = document.getElementById("btn-view-table");
  cardBtn.setAttribute("data-active", String(state.settings.view === "card"));
  cardBtn.setAttribute("aria-selected", String(state.settings.view === "card"));
  tableBtn.setAttribute("data-active", String(state.settings.view === "table"));
  tableBtn.setAttribute("aria-selected", String(state.settings.view === "table"));

  // Solid Glass Online Toggle
  const onlyOnlineBtn = document.getElementById("btn-online-only");
  onlyOnlineBtn.setAttribute("aria-pressed", String(state.onlyOnline));

  // Guard removed "raw" overlap mode -> fallback to "cluster"
  if (state.mapOverlapMode !== "cluster" && state.mapOverlapMode !== "spread") {
    state.mapOverlapMode = "cluster";
  }

  // Drawer Density Tabs (if present)
  document.querySelectorAll(".density-btn").forEach((btn) => {
    const active = btn.getAttribute("data-density") === state.settings.card_density;
    btn.setAttribute("data-active", String(active));
  });

  const heroLbl = document.getElementById("drawer-hero-label");
  if (heroLbl) heroLbl.textContent = isZh ? "顶部标语" : "Hero Wordmark";

  // Render Panel-Grouped Managed Settings Cards once per language, then patch switches & tabs in-place for smooth animations
  const swContainer = document.getElementById("managed-switches");
  const swHtml = (key, labelId) => renderTactileControl(`
    <button type="button" role="switch" data-tactile="tap" data-slot="switch" data-sw="${key}"${labelId ? ` aria-labelledby="${labelId}"` : ""} class="shrink-0 bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)">
      <span data-slot="switch-thumb"></span>
    </button>
  `);

  if (swContainer.dataset.langSig !== state.lang) {
    swContainer.dataset.langSig = state.lang;
    swContainer.innerHTML = `
      <!-- Panel Card: Merge Overview & Nodes (Mobile) / Merge Narrow Overview (Desktop) -->
      <div class="border rounded-md p-3.5">
        <div class="flex items-center justify-between gap-3">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold tracking-tight" style="color: var(--foreground);">
            <svg id="drawer-overview-merge-icon-narrow" aria-hidden="true" class="h-3.5 w-3.5 shrink-0" style="color: var(--muted-foreground);" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="4" width="11" height="11" rx="2"/><path d="M1.3 4.2h.2a1.3 1.3 0 0 1 1.3 1.3v8a1.3 1.3 0 0 1-1.3 1.3h-.2"/><path d="M22.7 4.2h-.2a1.3 1.3 0 0 0-1.3 1.3v8a1.3 1.3 0 0 0 1.3 1.3h.2"/><path d="M6.5 19.5h.01"/><path d="M10.3 19.5h3.4"/><path d="M17.5 19.5h.01"/></svg>
            <svg id="drawer-overview-merge-icon-mobile" aria-hidden="true" class="hidden h-3.5 w-3.5 shrink-0" style="color: var(--muted-foreground);" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="3" width="11" height="8" rx="1.8"/><path d="M1.3 3.2h.2a1.3 1.3 0 0 1 1.3 1.3v5a1.3 1.3 0 0 1-1.3 1.3h-.2"/><path d="M22.7 3.2h-.2a1.3 1.3 0 0 0-1.3 1.3v5a1.3 1.3 0 0 0 1.3 1.3h.2"/><rect x="3" y="15" width="18" height="6" rx="1.8"/></svg>
            <span id="drawer-overview-merge-label"></span>
          </span>
          ${swHtml("mobile_overview_inline", "drawer-overview-merge-label")}
        </div>
      </div>

      <!-- Panel Card: World Map -->
      <div class="border rounded-md p-3.5">
        <div class="flex items-center justify-between gap-3">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold tracking-tight" style="color: var(--foreground);">
            <svg class="h-3.5 w-3.5 shrink-0" style="color: var(--muted-foreground);" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
            <span>${t("mapTitle")}</span>
          </span>
          ${swHtml("show_world_map")}
        </div>

        <div id="drawer-map-subopts" class="mt-3 space-y-2.5 transition-opacity duration-200">
          <div class="space-y-1.5">
            <div id="drawer-map-overlap-label" class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "同区策略" : "Overlap Strategy"}</div>
            ${renderSegmentedTabs({
              ariaLabelledBy: "drawer-map-overlap-label",
              listClass: "flex h-8 w-full",
              attr: "data-overlap",
              fullWidth: true,
              options: [
                ["cluster", isZh ? "聚合" : "Cluster"],
                ["spread", isZh ? "微散开" : "Spread"],
              ],
            })}
          </div>

          <div class="flex items-center justify-between gap-3 pt-0.5">
            <span class="text-xs" style="color: var(--muted-foreground);">${isZh ? "地图时间显示" : "Map Clock"}</span>
            ${swHtml("show_map_clock")}
          </div>

          <div class="flex items-center justify-between gap-3">
            <span class="text-xs" style="color: var(--muted-foreground);">${isZh ? "地图昼夜晨昏线" : "Solar Terminator"}</span>
            ${swHtml("show_solar_terminator")}
          </div>
        </div>
      </div>

      <!-- Panel Card: Network & Traffic -->
      <div class="border rounded-md p-3.5">
        <div class="flex items-center justify-between gap-3">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold tracking-tight" style="color: var(--foreground);">
            <svg class="h-3.5 w-3.5 shrink-0" style="color: var(--muted-foreground);" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
            <span>${t("networkTitle")}</span>
          </span>
          ${swHtml("show_summary_bar")}
        </div>
      </div>

      <!-- Panel Card: Live Events -->
      <div class="border rounded-md p-3.5">
        <div class="flex items-center justify-between gap-3">
          <span class="inline-flex items-center gap-1.5 text-xs font-semibold tracking-tight" style="color: var(--foreground);">
            <svg class="h-3.5 w-3.5 shrink-0" style="color: var(--muted-foreground);" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"/></svg>
            <span>${t("eventsTitle")}</span>
          </span>
          ${swHtml("show_event_feed")}
        </div>
      </div>

      <!-- Panel Card: Appearance & Performance -->
      <div class="border space-y-2.5 rounded-md p-3.5">
        <div class="flex items-center gap-1.5 text-xs font-semibold tracking-tight" style="color: var(--foreground);">
          <svg class="h-3.5 w-3.5 shrink-0" style="color: var(--muted-foreground);" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 2 7l10 5 10-5-10-5Z"/><path d="m2 17 10 5 10-5"/><path d="m2 12 10 5 10-5"/></svg>
          <span>${isZh ? "外观与性能" : "Appearance & Performance"}</span>
        </div>
        <div class="space-y-1.5">
          <div id="drawer-appearance-label" class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "外观主题" : "Appearance"}</div>
          ${renderSegmentedTabs({
            ariaLabelledBy: "drawer-appearance-label",
            listClass: "flex h-8 w-full",
            attr: "data-drawer-appearance",
            fullWidth: true,
            options: [
              ["dark", isZh ? "暗黑" : "Dark"],
              ["light", isZh ? "明亮" : "Light"],
              ["system", isZh ? "跟随系统" : "System"],
            ],
          })}
        </div>
        <div class="space-y-1.5">
          <div id="drawer-layout-density-label" class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "布局密度" : "Layout Density"}</div>
          ${renderSegmentedTabs({
            ariaLabelledBy: "drawer-layout-density-label",
            listClass: "flex h-8 w-full",
            attr: "data-drawer-density",
            fullWidth: true,
            options: [
              ["compact", isZh ? "紧凑" : "Compact"],
              ["comfortable", isZh ? "标准" : "Standard"],
              ["roomy", isZh ? "宽松" : "Roomy"],
            ],
          })}
        </div>
        <div id="drawer-refresh-interval-field" class="space-y-1.5">
          <div class="flex items-center justify-between gap-2">
            <span id="drawer-refresh-interval-label" class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "刷新频率" : "Refresh Interval"}</span>
            <span id="drawer-refresh-interval-val" class="mono-num text-[11px]" style="color: var(--sg-subtle-fg);"></span>
          </div>
          ${renderSegmentedTabs({
            ariaLabelledBy: "drawer-refresh-interval-label",
            listClass: "flex h-8 w-full",
            attr: "data-drawer-refresh",
            fullWidth: true,
            options: [
              ["1", "1s"],
              ["2", "2s"],
              ["5", "5s"],
              ["10", "10s"],
              ["0", isZh ? "暂停" : "Pause"],
            ],
          })}
        </div>
        <div id="drawer-loading-effects-field" class="hidden space-y-1.5 pb-1">
          <div id="drawer-loading-effects-label" class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "加载动画" : "Loading Animation"}</div>
          <div id="drawer-loading-effects" role="radiogroup" aria-labelledby="drawer-loading-effects-label" class="space-y-1.5">
            ${SWEEP_EFFECTS.map((effectId) => {
              const meta = EFFECT_META[effectId];
              const ariaName = isZh ? meta.zh : meta.en;
              return `
                <button type="button" role="radio" data-loading-effect="${effectId}" aria-checked="false" aria-label="${ariaName}" class="sg-loader-option">
                  <canvas class="sg-loader-option-canvas" aria-hidden="true"></canvas>
                  <span class="sg-loader-option-check" aria-hidden="true">
                    <svg class="h-2.5 w-2.5" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m2.5 6.2 2.3 2.3 4.7-5"/></svg>
                  </span>
                </button>
              `;
            }).join("")}
          </div>
        </div>
        <div class="flex items-center justify-between gap-3">
          <span class="text-xs" style="color: var(--muted-foreground);">${isZh ? "低透明高性能模式" : "Reduce Transparency"}</span>
          ${swHtml("reduce_transparency")}
        </div>
      </div>
    `;

    loaderPreviewController?.destroy();
    const effectListEl = document.getElementById("drawer-loading-effects");
    if (effectListEl) {
      loaderPreviewController = mountLoadingEffectPreviews(effectListEl);
      effectListEl.querySelectorAll("[data-loading-effect]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (!state.loggedIn) return;
          const nextEffect = normalizeEffect(btn.getAttribute("data-loading-effect"));
          if (!await saveSiteSettings({ loading_effect: nextEffect })) return;
          state.settings.loading_effect = nextEffect;
          cacheLoadingEffect(nextEffect);
          globalLoader.setEffect(nextEffect);
          renderHeader();
        });
      });
    }

    swContainer.querySelectorAll("[data-sw]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const k = btn.getAttribute("data-sw");
        const nextVal = !state.settings[k];
        if (k === "mobile_overview_inline") {
          overviewCarousel.userInteracted = false;
          overviewCarousel.selectedSlideId = null;
          overviewCarousel.settledIndex = -1;
          overviewCarousel.lastLayoutSig = "";
        }
        setDisplayPreferences({ [k]: nextVal });
        if (k === "mobile_overview_inline") {
          requestAnimationFrame(() => {
            renderMapMarkers();
            drawNetSlatsChartCanvas();
          });
        }
      });
    });

    swContainer.querySelectorAll("[data-overlap]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setMapOverlapMode(btn.getAttribute("data-overlap"));
        storePreferences({ mapOverlapMode: state.mapOverlapMode });
        renderAll();
      });
    });

    swContainer.querySelectorAll("[data-drawer-appearance]").forEach((btn) => {
      btn.addEventListener("click", () => {
        applyAppearanceChange(btn.getAttribute("data-drawer-appearance"));
      });
    });

    swContainer.querySelectorAll("[data-drawer-density]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setDisplayPreferences({ card_density: btn.getAttribute("data-drawer-density") });
      });
    });

    swContainer.querySelectorAll("[data-drawer-refresh]").forEach((btn) => {
      btn.addEventListener("click", () => {
        setRefreshInterval(Number(btn.getAttribute("data-drawer-refresh")));
      });
    });
  }

  // Patch switches, overlap/density tabs, and map sub-options state in-place for smooth CSS transitions
  syncOverviewMergeLabel();
  swContainer.querySelectorAll("[data-sw]").forEach((btn) => {
    const k = btn.getAttribute("data-sw");
    const checked = Boolean(state.settings[k]);
    btn.setAttribute("aria-checked", String(checked));
    btn.toggleAttribute("data-checked", checked);
  });
  swContainer.querySelectorAll("[data-overlap]").forEach((btn) => {
    const active = btn.getAttribute("data-overlap") === state.mapOverlapMode;
    btn.setAttribute("data-active", String(active));
    btn.setAttribute("aria-pressed", String(active));
  });
  swContainer.querySelectorAll("[data-drawer-appearance]").forEach((btn) => {
    const active = btn.getAttribute("data-drawer-appearance") === state.appearance;
    btn.setAttribute("data-active", String(active));
    btn.setAttribute("aria-pressed", String(active));
  });
  swContainer.querySelectorAll("[data-drawer-density]").forEach((btn) => {
    const active = btn.getAttribute("data-drawer-density") === state.settings.card_density;
    btn.setAttribute("data-active", String(active));
    btn.setAttribute("aria-pressed", String(active));
  });
  const drawerRefreshField = document.getElementById("drawer-refresh-interval-field");
  if (drawerRefreshField) {
    drawerRefreshField.classList.toggle("hidden", state.privateSite);
  }
  const activeRefreshSeconds = normalizeRefreshInterval(state.settings.refresh_interval, DEFAULT_REFRESH_SECONDS);
  const drawerRefreshVal = document.getElementById("drawer-refresh-interval-val");
  if (drawerRefreshVal) {
    const isCustom = activeRefreshSeconds > 0 && !REFRESH_PRESET_SECONDS.includes(activeRefreshSeconds);
    drawerRefreshVal.textContent = isCustom
      ? (isZh ? `自定义 ${activeRefreshSeconds}s` : `Custom ${activeRefreshSeconds}s`)
      : formatRefreshBadge(activeRefreshSeconds, isZh);
  }
  swContainer.querySelectorAll("[data-drawer-refresh]").forEach((btn) => {
    const active = Number(btn.getAttribute("data-drawer-refresh")) === activeRefreshSeconds;
    btn.setAttribute("data-active", String(active));
    btn.setAttribute("aria-pressed", String(active));
  });
  const loadingEffectsField = document.getElementById("drawer-loading-effects-field");
  if (loadingEffectsField) {
    const wasHidden = loadingEffectsField.classList.contains("hidden");
    loadingEffectsField.classList.toggle("hidden", !state.loggedIn);
    if (wasHidden && state.loggedIn) {
      requestAnimationFrame(() => loaderPreviewController?.redrawAll());
    }
  }
  const activeLoadingEffect = normalizeEffect(state.settings.loading_effect);
  swContainer.querySelectorAll("[data-loading-effect]").forEach((btn) => {
    const active = btn.getAttribute("data-loading-effect") === activeLoadingEffect;
    btn.setAttribute("data-active", String(active));
    btn.setAttribute("aria-checked", String(active));
  });
  const mapSubOpts = document.getElementById("drawer-map-subopts");
  if (mapSubOpts) {
    const mapOn = Boolean(state.settings.show_world_map);
    mapSubOpts.classList.toggle("pointer-events-none", !mapOn);
    mapSubOpts.classList.toggle("opacity-45", !mapOn);
  }

  renderProbeStatus();
  renderSortSelect();
  renderViewOptionsMenu();

  renderSiteNotice(state.settings.site_notice);
  scheduleNavbarFit();
}

function syncGroupTabsFade(container) {
  if (!container) return;
  const maxScroll = container.scrollWidth - container.clientWidth;
  if (maxScroll <= 2) {
    container.removeAttribute("data-fade-left");
    container.removeAttribute("data-fade-right");
    return;
  }
  container.setAttribute("data-fade-left", String(container.scrollLeft > 4));
  container.setAttribute("data-fade-right", String(container.scrollLeft < maxScroll - 4));
}

function revealGroupTab(container, tab) {
  if (container.scrollWidth <= container.clientWidth) return;
  const { left, right } = tab.getBoundingClientRect();
  const start = container.getBoundingClientRect().left + container.clientLeft;
  const end = start + container.clientWidth;
  if ((left >= start && right <= end) || (left <= start && right >= end)) return;
  const fromStart = left - start;
  const fromEnd = right - end;
  const delta = Math.abs(fromStart) < Math.abs(fromEnd) ? fromStart : fromEnd;
  const smooth = window.matchMedia("(prefers-reduced-motion: no-preference)").matches;
  container.scrollBy({ left: delta, behavior: smooth ? "smooth" : "instant" });
}

function renderGroups() {
  const counts = Object.assign(Object.create(null), { ALL: state.nodes.length });
  state.nodes.forEach((n) => {
    for (const g of getNodeGroupKeys(n)) {
      counts[g] = (counts[g] || 0) + 1;
    }
  });
  const presentGroups = Object.keys(counts)
    .filter((g) => g !== "ALL" && counts[g] > 0)
    .sort((a, b) => {
      if (a === UNGROUPED_KEY && b !== UNGROUPED_KEY) return 1;
      if (b === UNGROUPED_KEY && a !== UNGROUPED_KEY) return -1;
      const ia = CONTINENT_ORDER.indexOf(a);
      const ib = CONTINENT_ORDER.indexOf(b);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return a.localeCompare(b);
    });
  if (state.group !== "ALL" && !counts[state.group]) {
    state.group = "ALL";
  }
  const groups = ["ALL", ...presentGroups];
  const firstCustomIdx = groups.findIndex((g, idx) => idx > 0 && !CONTINENT_ORDER.includes(g));
  const hasContinents = groups.some((g) => CONTINENT_ORDER.includes(g));

  const container = document.getElementById("group-tabs");
  if (!container.dataset.fadeBound) {
    container.dataset.fadeBound = "1";
    container.addEventListener("scroll", () => syncGroupTabsFade(container), { passive: true });
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(() => syncGroupTabsFade(container)).observe(container);
    }
  }
  const groupSig = JSON.stringify([state.lang, groups.map(g => [g, counts[g]])]);
  if (container.dataset.sig !== groupSig) {
    container.dataset.sig = groupSig;
    container.innerHTML = groups.map((g, idx) => {
      const label = formatGroupLabel(g);
      const divider = hasContinents && idx === firstCustomIdx
        ? `<span role="separator" aria-orientation="vertical" class="sg-group-divider" aria-hidden="true"></span>`
        : "";
      return `${divider}
        <button type="button" role="tab" data-slot="tabs-trigger" data-group="${escapeHtml(g)}" class="${TABS_TRIGGER_BASE_CLASS} shrink-0 px-2.5 text-xs font-medium">
          <span>${escapeHtml(label)}</span>
          <span class="mono-num shrink-0 text-[11px] opacity-65">${counts[g]}</span>
        </button>
      `;
    }).join("");

    container.querySelectorAll("[data-group]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.group = btn.getAttribute("data-group");
        revealGroupTab(container, btn);
        renderAll();
      });
    });
    requestAnimationFrame(() => syncGroupTabsFade(container));
  }

  container.querySelectorAll("[data-group]").forEach((btn) => {
    const active = state.group === btn.getAttribute("data-group");
    btn.setAttribute("data-active", String(active));
    btn.setAttribute("aria-selected", String(active));
  });
}

function renderMeter(label, valueText, pct, subText, metricKey) {
  const color = toneColor(pct);
  return `
    <div class="space-y-1">
      <div class="flex items-center justify-between text-[11px]">
        <span style="color: var(--muted-foreground);">${label}</span>
        <span data-m-val="${metricKey}" class="mono-num font-medium" style="color: ${pct >= 70 ? color : "var(--foreground)"};">
          ${valueText}${subText ? `<span class="ml-1 font-normal" style="color: var(--sg-subtle-fg);">${subText}</span>` : ""}
        </span>
      </div>
      <div data-slot="progress-track" class="bg-muted h-1.5 w-full overflow-hidden rounded-full">
        <div data-m-bar="${metricKey}" data-slot="progress-indicator" class="h-full rounded-full" style="width: ${Math.min(100, Math.max(0, pct))}%; background: ${color};"></div>
      </div>
    </div>
  `;
}

function renderCardGrid(list) {
  const density = state.settings.card_density;
  const compact = density === "compact";
  const roomy = density === "roomy";
  const minCardW = compact ? "272px" : roomy ? "360px" : "320px";
  return `
    <div class="grid ${compact ? "gap-3" : roomy ? "gap-4" : "gap-3.5"} px-4 pb-4 pt-1" style="grid-template-columns: repeat(auto-fill, minmax(min(100%, ${minCardW}), 1fr));">
      ${list.map((n) => {
        const ramPct = n.ramTotal > 0 ? n.ramUsed / n.ramTotal * 100 : 0;
        const diskPct = n.diskTotal > 0 ? n.diskUsed / n.diskTotal * 100 : 0;
        const quotaPct = n.trafficLimitTB > 0 ? (n.trafficUsedTB / n.trafficLimitTB) * 100 : 0;
        const dotColor = nodeStatusColor(n);
        const showTags = state.settings.show_tags && n.tags.length > 0;
        const showLoad = state.settings.show_load_temp && n.online;
        const showBilling = state.loggedIn && state.settings.show_pricing && (Boolean(n.price) || n.expireDays !== null);

        return `
          <article data-slot="card" data-node="${escapeHtml(n.uuid)}" tabindex="0" class="km-node-card bg-card hover:bg-card/80 relative flex cursor-pointer flex-col rounded-lg ${compact ? "gap-3 p-4" : "gap-4 p-5"} ${!n.online ? "sg-node-offline" : ""}">
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0">
                <div class="flex items-center gap-2">
                  ${renderFlagBadge(n.region, "md")}
                  <h3 class="truncate text-sm font-medium tracking-tight">${escapeHtml(n.name)}</h3>
                  ${isNodeFeatured(n) ? renderPinnedBadge(n.uuid, true) : ""}
                </div>
              </div>
              ${renderNodeBadge(`
                <span data-m-dot aria-hidden="true" class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style="background: ${dotColor};"></span>
                <span data-m-uptime>${n.online ? formatUptime(n.uptimeSec) : t("offline")}</span>
              `, { classes: n.online ? "mono-num" : "mono-num km-node-badge-offline" })}
            </div>

            <div class="grid ${compact ? "grid-cols-3 gap-2.5" : roomy ? "grid-cols-1 gap-2.5" : "grid-cols-1 gap-2"}">
              ${renderMeter("CPU", n.online ? `${n.cpu.toFixed(1)}%` : "—", n.online ? n.cpu : 0, "", "cpu")}
              ${renderMeter("RAM", n.online && n.ramTotal ? `${ramPct.toFixed(0)}%` : "—", n.online ? ramPct : 0, compact || !n.online || !n.ramTotal ? "" : `${formatCapacity(n.ramUsed)}/${formatCapacity(n.ramTotal)}G`, "ram")}
              ${renderMeter("Disk", n.hasTelemetry && n.diskTotal ? `${diskPct.toFixed(0)}%` : "—", diskPct, compact || !n.hasTelemetry || !n.diskTotal ? "" : `${formatCapacity(n.diskUsed)}/${formatCapacity(n.diskTotal)}G`, "disk")}
            </div>

            <div class="border rounded-md px-2.5 py-2 text-[11px]">
              <div class="flex items-center justify-between mono-num">
                <span style="color: var(--muted-foreground);">↑ <strong data-m-up class="font-medium" style="color: var(--foreground);">${formatRate(n.online ? n.netOut : 0)}</strong></span>
                <span style="color: var(--muted-foreground);">↓ <strong data-m-down class="font-medium" style="color: var(--foreground);">${formatRate(n.online ? n.netIn : 0)}</strong></span>
              </div>
              ${state.settings.show_total_traffic ? `
                <div class="mt-1 flex items-center justify-between mono-num text-[10.5px]" style="color: var(--sg-subtle-fg);">
                  <span>↑ <span data-m-totup>${formatTrafficGB(n.totalUpGB)}</span></span>
                  <span>↓ <span data-m-totdown>${formatTrafficGB(n.totalDownGB)}</span></span>
                </div>
              ` : ""}
              ${state.settings.show_traffic_bar && n.trafficLimitTB > 0 ? `
                <div class="mt-2 space-y-1">
                  <div class="flex items-center justify-between text-[10px] mono-num" style="color: var(--sg-subtle-fg);">
                    <span>${t("quota")}</span>
                    <span>${n.trafficUsedTB.toFixed(2)} / ${n.trafficLimitTB.toFixed(1)} TB (${quotaPct.toFixed(0)}%)</span>
                  </div>
                  <div data-slot="progress-track" class="bg-muted h-1 w-full overflow-hidden rounded-full">
                    <div data-slot="progress-indicator" class="h-full rounded-full" style="width: ${Math.min(100, quotaPct)}%; background: ${toneColor(quotaPct)};"></div>
                  </div>
                </div>
              ` : ""}
            </div>

            ${showTags || showLoad || showBilling ? `
              <div class="mt-auto flex min-h-[24px] flex-wrap items-center ${showTags ? "justify-between" : "justify-end"} gap-2 pt-0.5 text-[11px]" style="color: var(--sg-subtle-fg);">
                ${showTags ? `<div class="flex flex-wrap items-center gap-1.5">${n.tags.slice(0, compact ? 2 : roomy ? 4 : 3).map(renderTag).join("")}</div>` : ""}
                ${showLoad || showBilling ? `
                  <div class="flex items-center gap-2 mono-num">
                    ${showLoad ? `<span data-m-load>L ${n.load.toFixed(2)}</span>${n.temp > 0 ? `<span>${n.temp.toFixed(0)}°C</span>` : ""}` : ""}
                    ${showBilling ? `<span style="color: var(--muted-foreground);">${escapeHtml(formatPriceLabel(n.price))}${n.price && n.expireDays !== null ? " · " : ""}${n.expireDays !== null ? `${n.expireDays}d` : ""}</span>` : ""}
                  </div>
                ` : ""}
              </div>
            ` : ""}
          </article>
        `;
      }).join("")}
    </div>
  `;
}

function renderTableView(list) {
  const en = state.lang === "en";
  const density = state.settings.card_density;
  const compact = density === "compact";
  const roomy = density === "roomy";
  const showBillingCol = state.loggedIn && state.settings.show_pricing;
  const cols = [
    { min: 220, track: "minmax(220px, 2.6fr)" },
    { min: 76, track: "minmax(76px, 0.80fr)" },
    { min: 76, track: "minmax(76px, 0.80fr)" },
    { min: 76, track: "minmax(76px, 0.80fr)" },
    { min: 112, track: "minmax(112px, 1.00fr)" },
  ];
  if (state.settings.show_total_traffic) cols.push({ min: 104, track: "minmax(104px, 0.92fr)" });
  if (state.settings.show_traffic_bar) cols.push({ min: 98, track: "minmax(98px, 0.90fr)" });
  if (state.settings.show_load_temp) cols.push({ min: 82, track: "minmax(82px, 0.72fr)" });
  cols.push(showBillingCol ? { min: 108, track: "minmax(108px, 0.80fr)" } : { min: 78, track: "minmax(78px, 0.56fr)" });

  const gridCols = cols.map((c) => c.track).join(" ");
  const minTableWidth = cols.reduce((acc, c) => acc + c.min, 24);

  return `
    <div class="px-4 pb-4 pt-1">
      <div data-slot="table-container" class="sg-table-shell bg-card overflow-hidden rounded-lg">
        <div class="sg-scroll-thin overflow-x-auto">
          <div data-slot="table" role="table" class="km-ui-table w-full text-left text-xs" style="min-width: ${minTableWidth}px; --sg-table-cols: ${gridCols};">
            <!-- Bright outer top header slab (px-3 = 6px outer frame + 6px inner well padding for 1:1 column alignment) -->
            <div data-slot="table-header" role="rowgroup" class="px-3">
              <div role="row" class="sg-table-grid items-center ${roomy ? "py-3" : "py-2.5"} text-[11px] font-medium" style="color: var(--muted-foreground);">
                <div role="columnheader" class="min-w-0 px-2.5">${en ? "Node / Region" : "节点 / 区域"}</div>
                <div role="columnheader" class="min-w-0 px-2.5">CPU</div>
                <div role="columnheader" class="min-w-0 px-2.5">${en ? "RAM" : "内存"}</div>
                <div role="columnheader" class="min-w-0 px-2.5">${en ? "Disk" : "磁盘"}</div>
                <div role="columnheader" class="min-w-0 whitespace-nowrap px-2.5">${en ? "Live Speed" : "实时速率"}</div>
                ${state.settings.show_total_traffic ? `<div role="columnheader" class="min-w-0 whitespace-nowrap px-2.5">${en ? "Total Traffic" : "累计流量"}</div>` : ""}
                ${state.settings.show_traffic_bar ? `<div role="columnheader" class="min-w-0 px-2.5">${en ? "Monthly Quota" : "月流量"}</div>` : ""}
                ${state.settings.show_load_temp ? `<div role="columnheader" class="min-w-0 px-2.5">${en ? "Load / Temp" : "负载 / 温度"}</div>` : ""}
                <div role="columnheader" class="min-w-0 px-2.5 text-right">${showBillingCol ? (en ? "Uptime / Billing" : "在线 / 费用") : (en ? "Uptime" : "在线时长")}</div>
              </div>
            </div>

            <!-- Recessed rounded-rectangle shadow body well (zero row separators) -->
            <div class="px-1.5 pb-1.5">
              <div data-slot="table-body" role="rowgroup" class="sg-table-body ${roomy ? "space-y-1" : "space-y-0.5"} p-1.5">
                ${list.map((n) => {
                  const ramPct = n.ramTotal > 0 ? n.ramUsed / n.ramTotal * 100 : 0;
                  const diskPct = n.diskTotal > 0 ? n.diskUsed / n.diskTotal * 100 : 0;
                  const quotaPct = n.trafficLimitTB > 0 ? (n.trafficUsedTB / n.trafficLimitTB) * 100 : 0;
                  const dotColor = nodeStatusColor(n);
                  const upParts = formatRateParts(n.online ? n.netOut : 0);
                  const downParts = formatRateParts(n.online ? n.netIn : 0);
                  const totUpParts = formatTrafficPartsGB(n.totalUpGB);
                  const totDownParts = formatTrafficPartsGB(n.totalDownGB);

                  const miniBar = (pct, key) => `
                    <div data-slot="progress-track" class="bg-muted mt-1 h-1 ${roomy ? "w-16" : "w-14"} overflow-hidden rounded-full">
                      <div ${key ? `data-m-bar="${key}"` : ""} data-slot="progress-indicator" class="h-full rounded-full" style="width: ${pct}%; background: ${toneColor(pct)};"></div>
                    </div>
                  `;

                  return `
                    <div data-slot="table-row" role="row" data-node="${escapeHtml(n.uuid)}" tabindex="0" class="km-ui-table-row sg-table-row sg-table-grid cursor-pointer items-center ${compact ? "py-1.5" : roomy ? "py-2.5" : "py-2"} ${!n.online ? "sg-node-offline" : ""}">
                      <div role="cell" class="min-w-0 px-2.5">
                        <div class="flex items-center gap-2">
                          <span data-m-dot class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style="background: ${dotColor};"></span>
                          ${renderFlagBadge(n.region, "md")}
                          <span class="truncate font-medium">${escapeHtml(n.name)}</span>
                          ${isNodeFeatured(n) ? renderPinnedBadge(n.uuid, true) : ""}
                        </div>
                        <div class="mt-0.5 truncate pl-3.5 text-[11px]" style="color: var(--sg-subtle-fg);">${escapeHtml(formatNodeGroupsLabel(n))}${state.settings.show_tags && n.tags.length ? ` · ${escapeHtml(n.tags.slice(0, 2).join(" / "))}` : ""}</div>
                      </div>
                      <div role="cell" class="min-w-0 px-2.5 mono-num">
                        <div data-m-val="cpu" style="color: ${n.cpu >= 70 ? toneColor(n.cpu) : "var(--foreground)"};">${n.online ? `${n.cpu.toFixed(1)}%` : "—"}</div>
                        ${miniBar(n.online ? n.cpu : 0, "cpu")}
                      </div>
                      <div role="cell" class="min-w-0 px-2.5 mono-num">
                        <div style="color: ${ramPct >= 70 ? toneColor(ramPct) : "var(--foreground)"};">${n.online && n.ramTotal ? `${ramPct.toFixed(0)}%` : "—"}</div>
                        ${miniBar(n.online ? ramPct : 0, "")}
                      </div>
                      <div role="cell" class="min-w-0 px-2.5 mono-num">
                        <div>${n.hasTelemetry && n.diskTotal ? diskPct.toFixed(0) + "%" : "—"}</div>
                        ${miniBar(diskPct, "")}
                      </div>
                      <div role="cell" class="min-w-0 px-2.5 mono-num whitespace-nowrap">
                        <div class="sg-rate-line">
                          <span class="sg-dir-arrow" aria-hidden="true">↑</span>
                          <span data-m-up>${upParts.value}</span>
                          <span data-m-up-unit style="color: var(--sg-subtle-fg);">${upParts.unit}</span>
                        </div>
                        <div class="sg-rate-line" style="color: var(--muted-foreground);">
                          <span class="sg-dir-arrow" aria-hidden="true">↓</span>
                          <span data-m-down>${downParts.value}</span>
                          <span data-m-down-unit style="color: var(--sg-subtle-fg);">${downParts.unit}</span>
                        </div>
                      </div>
                      ${state.settings.show_total_traffic ? `
                        <div role="cell" class="min-w-0 px-2.5 mono-num whitespace-nowrap">
                          <div class="sg-traffic-line">
                            <span class="sg-dir-arrow" aria-hidden="true">↑</span>
                            <span data-m-totup>${totUpParts.value}</span>
                            <span data-m-totup-unit style="color: var(--sg-subtle-fg);">${totUpParts.unit}</span>
                          </div>
                          <div class="sg-traffic-line" style="color: var(--muted-foreground);">
                            <span class="sg-dir-arrow" aria-hidden="true">↓</span>
                            <span data-m-totdown>${totDownParts.value}</span>
                            <span data-m-totdown-unit style="color: var(--sg-subtle-fg);">${totDownParts.unit}</span>
                          </div>
                        </div>
                      ` : ""}
                      ${state.settings.show_traffic_bar ? `
                        <div role="cell" class="min-w-0 px-2.5 mono-num whitespace-nowrap">
                          <div class="truncate">${n.trafficLimitTB > 0 ? `${n.trafficUsedTB.toFixed(2)}/${n.trafficLimitTB}T` : formatTrafficGB(n.trafficUsedTB * 1024)}</div>
                          ${n.trafficLimitTB > 0 ? miniBar(quotaPct, "") : `<div class="text-[10px]" style="color: var(--sg-subtle-fg);">${en ? "Unlimited" : "不限"}</div>`}
                        </div>
                      ` : ""}
                      ${state.settings.show_load_temp ? `
                        <div role="cell" class="min-w-0 px-2.5 mono-num whitespace-nowrap">
                          <div data-m-load>${n.online ? n.load.toFixed(2) : "—"}</div>
                          ${n.online && n.temp > 0 ? `<div class="text-[11px]" style="color: var(--sg-subtle-fg);">${n.temp.toFixed(1)}°C</div>` : ""}
                        </div>
                      ` : ""}
                      <div role="cell" class="min-w-0 px-2.5 text-right mono-num whitespace-nowrap">
                        <div data-m-uptime>${n.online ? formatUptime(n.uptimeSec) : t("offline")}</div>
                        ${showBillingCol && (Boolean(n.price) || n.expireDays !== null) ? `<div class="truncate text-[11px]" style="color: var(--sg-subtle-fg);">${escapeHtml(formatPriceLabel(n.price))}${n.price && n.expireDays !== null ? " · " : ""}${n.expireDays !== null ? `${n.expireDays}d` : ""}</div>` : ""}
                      </div>
                    </div>
                  `;
                }).join("")}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
}

const nodesContainer = document.getElementById("nodes-container");
const nodeMarkup = document.createElement('div');

function renderNodes() {
  const list = getFilteredNodes();
  nodeMarkup.innerHTML = list.length
    ? (state.settings.view === 'card' ? renderCardGrid(list) : renderTableView(list))
    : `<p class="py-14 text-center text-xs" style="color: var(--muted-foreground);" role="status">${emptyNodesMessage()}</p>`;
  morphdom(nodesContainer, nodeMarkup, {
    childrenOnly: true,
    getNodeKey: element => element.id || element.dataset?.node,
    onBeforeElUpdated: (current, next) => !current.isEqualNode(next),
  });
}

function activateNode(event) {
  const unpin = event.target.closest('[data-unpin-node]');
  if (unpin) {
    togglePinnedNode(unpin.dataset.unpinNode);
    return;
  }
  const node = event.target.closest('[data-node]');
  if (node) openDetailRoute(node.dataset.node, node);
}

nodesContainer.addEventListener('click', activateNode);
nodesContainer.addEventListener('keydown', event => {
  if (event.target.matches('[data-node]') && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    activateNode(event);
  }
});

const detailRoutePattern = /^\/instance\/([^/]+)\/?$/;
const detailRouteStatus = document.getElementById("detail-route-status");
let detailNodesReady = false;

function detailPath(nodeId) {
  return `${nodeId === null ? "/" : `/instance/${encodeURIComponent(nodeId)}`}${location.search}${location.hash}`;
}

function legacyCopyText(text, hostEl) {
  const previousFocus = document.activeElement;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.tabIndex = -1;
  field.style.cssText = "position:fixed;top:0;left:0;font-size:16px;opacity:0;pointer-events:none;";
  (hostEl || document.body).append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } finally {
    field.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }
}

async function copyDetailUrl(nodeId, dialog, isCurrent) {
  const url = detailRoutePattern.test(location.pathname) ? location.href : new URL(detailPath(nodeId), location.origin).href;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      // A superseded rejection must not write to the clipboard or move focus via the fallback.
      if (!isCurrent()) return false;
    }
  }
  return legacyCopyText(url, dialog);
}

let lastCopyAnnouncedMessage = "";

function selectDetailNode(nodeId, invoker) {
  if (state.selectedNodeId === nodeId) return;
  state.selectedNodeId = nodeId;
  state.detailTab = "load";
  state.detailPingFocus = -1;
  state.detailPingExpanded = false;
  renderDetailModal({ invoker });
}

function openDetailRoute(nodeId, invoker) {
  detailRouteStatus.textContent = "";
  if (!detailRoutePattern.test(location.pathname)) {
    history.pushState({ ...history.state, paneDetail: true }, "", detailPath(nodeId));
  } else if (state.selectedNodeId !== nodeId) {
    history.replaceState(history.state, "", detailPath(nodeId));
  }
  selectDetailNode(nodeId, invoker);
}

function dismissDetailModal() {
  if (state.selectedNodeId === null) return;
  closeDetailModal();
  if (!detailRoutePattern.test(location.pathname)) return;
  if (history.state?.paneDetail) history.back();
  else history.replaceState(history.state, "", detailPath(null));
}

function syncDetailRoute() {
  const match = detailRoutePattern.exec(location.pathname);
  detailRouteStatus.textContent = "";
  if (!match) {
    if (state.selectedNodeId !== null) closeDetailModal();
    return;
  }
  if (!detailNodesReady || state.privateSite) return;

  let nodeId;
  try { nodeId = decodeURIComponent(match[1]); } catch { /* Invalid path encoding. */ }
  const node = state.nodes.find(({ uuid }) => uuid === nodeId);
  if (!node) {
    if (state.selectedNodeId !== null) closeDetailModal();
    history.replaceState({ ...history.state, paneDetail: false }, "", detailPath(null));
    detailRouteStatus.textContent = bilingual("找不到该节点。", "Node not found.");
    return;
  }
  selectDetailNode(nodeId);
}

window.addEventListener("popstate", syncDetailRoute);

const DETAIL_PLOT_BASE_HEIGHT = 212;
const DETAIL_PING_COLLAPSED_COUNT = 2;
const DETAIL_PING_TRACK_ROWS = 9;
const DETAIL_EXPAND_EASE = [0.22, 1, 0.36, 1];
// Detail history timing from v1.0.3, separate from the loading-indicator threshold.
const DETAIL_STATE_EASE = [0.55, 0, 0.35, 1];
const DETAIL_STATE_IN_DURATION = 420;
const DETAIL_STATE_OUT_DURATION = 340;
let detailChartMeta = null;
let detailChartHoverCol = -1;
let detailCloseTimer = 0;
let previewDetailTransitionTimer = 0;
let activeDetailModalHandlers = null;
let detailChartTransition = {
  rafId: 0,
  active: false,
  pingExpandProgress: 0,
  contentReveal: 1,
  canvasMinHeight: 0,
  anchorPlotBoxTop: null,
  anchorPlotBoxH: null,
  overrideHistory: null,
  overrideTab: null,
  overridePingFocus: -1,
};

function cancelDetailChartTransition() {
  if (detailChartTransition.rafId) {
    cancelAnimationFrame(detailChartTransition.rafId);
    detailChartTransition.rafId = 0;
  }
  detailChartTransition.active = false;
  detailChartTransition.pingExpandProgress = state.detailPingExpanded ? 1 : 0;
  detailChartTransition.contentReveal = 1;
  detailChartTransition.canvasMinHeight = 0;
  detailChartTransition.anchorPlotBoxTop = null;
  detailChartTransition.anchorPlotBoxH = null;
  detailChartTransition.overrideHistory = null;
  detailChartTransition.overrideTab = null;
  const dialog = document.getElementById("detail-dialog");
  if (dialog) dialog.style.height = "";
  const legendSlot = document.getElementById("detail-legend-slot");
  if (legendSlot) {
    legendSlot.style.height = "";
    legendSlot.inert = false;
    if (legendSlot.firstElementChild) legendSlot.firstElementChild.style.opacity = "";
  }
  const statusEl = document.getElementById("detail-history-status");
  if (statusEl) {
    statusEl.style.opacity = "";
    statusEl.style.transform = "";
    const pausedWhisper = statusEl.querySelector(":scope > .sg-detail-loading-whisper");
    if (pausedWhisper?.style.animationPlayState === "paused") {
      statusEl.replaceChildren();
    }
  }
  const expandWrap = document.getElementById("detail-ping-expand-wrap");
  if (expandWrap) {
    expandWrap.inert = false;
    expandWrap.style.opacity = "";
    expandWrap.style.transform = "";
  }
  const expandSvg = document.querySelector("#btn-detail-ping-expand svg");
  if (expandSvg) {
    expandSvg.style.transition = "";
    expandSvg.style.transform = "";
  }
}

function evalCubicBezier(p1x, p1y, p2x, p2y, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const cx = 3 * p1x;
  const bx = 3 * (p2x - p1x) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * p1y;
  const by = 3 * (p2y - p1y) - cy;
  const ay = 1 - cy - by;
  let t = x;
  for (let i = 0; i < 6; i++) {
    const fx = ((ax * t + bx) * t + cx) * t - x;
    const dfx = (3 * ax * t + 2 * bx) * t + cx;
    if (Math.abs(fx) < 1e-5 || Math.abs(dfx) < 1e-6) break;
    t = Math.max(0, Math.min(1, t - fx / dfx));
  }
  return ((ay * t + by) * t + cy) * t;
}

function detailPlotHeight(tab, pingCount, expanded) {
  if (tab !== "ping" || !expanded || state.detailPingFocus >= 0 || !pingCount || pingCount <= DETAIL_PING_COLLAPSED_COUNT) {
    return DETAIL_PLOT_BASE_HEIGHT;
  }
  const totalRows = pingCount * DETAIL_PING_TRACK_ROWS + (pingCount - 1);
  return Math.max(DETAIL_PLOT_BASE_HEIGHT, Math.ceil(totalRows * 7.3) + 74);
}

function closeDetailModal() {
  state.selectedNodeId = null;
  state.detailPingFocus = -1;
  state.detailPingExpanded = false;
  activeDetailModalHandlers = null;
  cancelDetailChartTransition();
  clearTimeout(previewDetailTransitionTimer);
  detailHistory?.controller?.abort();
  detailHistory = undefined;
  detailChartHoverCol = -1;
  detailChartMeta = null;
  detailNetMeta = null;
  detailNetHover.clientX = null;
  detailNetHover.kind = null;
  const modal = document.getElementById("detail-modal");
  if (!modal || !modal.open) {
    syncMobileOverlayState();
    return;
  }
  modal.setAttribute("data-open", "false");
  syncMobileOverlayState();
  clearTimeout(detailCloseTimer);
  const finishClose = () => {
    clearTimeout(detailCloseTimer);
    if (!state.selectedNodeId && modal.open) {
      modal.close();
      syncMobileOverlayState();
    }
  };
  if (state.mobileAppMode) {
    const dialogEl = document.getElementById("detail-dialog");
    const transitions = modal.getAnimations({ subtree: true }).filter(({ effect }) =>
      effect?.target === dialogEl || effect?.target === modal
    );
    if (transitions.length) {
      Promise.allSettled(transitions.map((tr) => tr.finished)).then(finishClose);
      detailCloseTimer = setTimeout(finishClose, 480);
    } else {
      detailCloseTimer = setTimeout(finishClose, 420);
    }
  } else {
    detailCloseTimer = setTimeout(finishClose, 170);
  }
}

let detailHistory;
const pingPalette = ['ct', 'cu', 'cm'];
let featuredPingTaskOrder = new Map();
let pingNodeIds = new Set();

function pingSeries(series) {
  return series.map((item, index) => {
    const key = pingPalette[index % pingPalette.length];
    return { ...item, key, label: item.name, swatch: `var(--sg-series-${key})` };
  });
}

function buildPreviewDetailHistory(hours) {
  const endTime = Date.now();
  const startTime = endTime - hours * 60 * 60 * 1000;
  const makeBuckets = (cols) => {
    const step = (endTime - startTime) / cols;
    const starts = Array.from({ length: cols }, (_, i) => Math.round(startTime + i * step));
    const ends = Array.from({ length: cols }, (_, i) => Math.round(startTime + (i + 1) * step));
    return { count: cols, starts, ends, columns: null };
  };
  const load = {
    empty: false,
    startTime,
    endTime,
    sample(cols) {
      const buckets = makeBuckets(cols);
      const cpu = Array.from({ length: cols }, (_, i) =>
        Number((22 + Math.sin(i * 0.28 + hours) * 9 + Math.cos(i * 0.11) * 4).toFixed(1))
      );
      const ram = Array.from({ length: cols }, (_, i) =>
        Number((44 + Math.sin(i * 0.08 + hours * 0.5) * 3.2).toFixed(1))
      );
      return { buckets, usesCurrentRamCapacity: false, cpu, ram };
    },
  };
  const pingDefs = [
    { id: 1, name: '江苏镇江电信 · CN2 GIA 骨干测试节点', base: 42, amp: 8, avgLoss: 0 },
    { id: 2, name: '上海联通 · CU9929 精品网', base: 56, amp: 11, avgLoss: 0 },
    { id: 3, name: '广州移动 · CMI 国际出口专线', base: 68, amp: 14, avgLoss: 0.4 },
    { id: 4, name: '北京教育网 · CERNET 华北节点', base: 74, amp: 12, avgLoss: 0 },
    { id: 5, name: '香港 BGP · 亚太低延迟跨境回程测试节点', base: 31, amp: 6, avgLoss: 0 },
  ];
  const pingSeriesMeta = pingDefs.map((d) => ({
    id: d.id,
    name: d.name,
    latest: { time: endTime, value: d.base, loss: 0 },
    avgLoss: d.avgLoss,
    maxLatency: d.base + d.amp + 18,
  }));
  const ping = {
    startTime,
    endTime,
    series: pingSeriesMeta,
    sample(cols) {
      const buckets = makeBuckets(cols);
      return {
        series: pingDefs.map((d, idx) => {
          const values = Array.from({ length: cols }, (_, i) =>
            Math.round(d.base + Math.sin(i * 0.26 + idx * 1.3 + hours) * d.amp + (i % 19 === 0 ? 12 : 0))
          );
          const losses = Array.from({ length: cols }, (_, i) => (d.avgLoss > 0 && i === Math.floor(cols * 0.62) ? 12 : 0));
          return { ...pingSeriesMeta[idx], buckets, values, losses };
        }),
      };
    },
  };
  return { load, ping };
}

function notifyDetailHistorySettled(nodeUuid, tab) {
  const modal = document.getElementById("detail-modal");
  if (modal?.open && activeDetailModalHandlers?.uuid === nodeUuid) {
    activeDetailModalHandlers.onHistorySettled(tab);
  } else {
    renderDetailModal();
  }
}

function ensureDetailHistory(node) {
  const { detailHours: hours } = state;
  const hasPing = (detailHistory?.uuid === node.uuid && Boolean(detailHistory.hasPing))
    || pingNodeIds.has(node.uuid);
  if (import.meta.env.DEV && node.uuid === 'preview-node-1') {
    if (detailHistory?.uuid === node.uuid && detailHistory.hours === hours) return;
    clearTimeout(previewDetailTransitionTimer);
    const request = {
      uuid: node.uuid,
      hours,
      load: undefined,
      ping: undefined,
      hasPing,
      previewMode: detailHistory?.previewMode ?? 'transition',
      controller: new AbortController(),
    };
    detailHistory = request;
    if (request.previewMode === 'transition') {
      previewDetailTransitionTimer = setTimeout(() => {
        if (detailHistory !== request || state.selectedNodeId !== node.uuid) return;
        const mock = buildPreviewDetailHistory(hours);
        request.load = mock.load;
        notifyDetailHistorySettled(node.uuid, 'load');
        previewDetailTransitionTimer = setTimeout(() => {
          if (detailHistory !== request || state.selectedNodeId !== node.uuid) return;
          request.ping = mock.ping;
          request.hasPing = true;
          pingNodeIds.add(node.uuid);
          notifyDetailHistorySettled(node.uuid, 'ping');
        }, 450);
      }, 650);
    }
    return;
  }
  if (detailHistory?.uuid === node.uuid && detailHistory.hours === hours) return;
  detailHistory?.controller?.abort();
  const request = { uuid: node.uuid, hours, hasPing, controller: new AbortController() };
  detailHistory = request;
  for (const tab of ['load', 'ping']) {
    loadNodeHistory(node.uuid, hours, tab, request.controller.signal, featuredPingTaskOrder).then(
      result => {
        request[tab] = result;
        if (tab === 'ping' && result.series.length) {
          request.hasPing = true;
          pingNodeIds.add(node.uuid);
        }
      },
      error => { if (error.name !== 'AbortError') request[tab] = false; },
    ).then(() => {
      if (detailHistory === request && state.selectedNodeId === node.uuid) {
        notifyDetailHistorySettled(node.uuid, tab);
      }
    });
  }
}

function historyStatus(tab) {
  const data = detailHistory?.[tab];
  if (data === false) return bilingual('读取记录失败', 'Could not load records');
  if (tab === 'load' ? data.empty : data.series.length === 0) return bilingual('暂无历史记录', 'No history records');
  return '';
}

function buildDetailWhisperHtml(label) {
  return `<span class="sg-detail-loading-whisper" style="--sg-loading-delay: ${LOADING_INDICATOR_DELAY_MS}ms"><span aria-hidden="true" class="sg-skel-dot h-[6px] w-[6px] shrink-0"></span><span>${escapeHtml(label)}</span></span>`;
}

function setDetailWhisper(el, label) {
  const existing = el.querySelector(":scope > .sg-detail-loading-whisper");
  if (existing) {
    const labelEl = existing.lastElementChild;
    if (labelEl && labelEl.textContent !== label) labelEl.textContent = label;
    if (existing.style.animationPlayState) existing.style.animationPlayState = "";
    return;
  }
  el.innerHTML = buildDetailWhisperHtml(label);
}

function getDetailWhisperOpacity(el) {
  const whisper = el?.querySelector(":scope > .sg-detail-loading-whisper");
  if (!whisper) return 0;
  return Number(getComputedStyle(whisper).opacity) * Number(getComputedStyle(el).opacity);
}

function isDetailWhisperVisible(el) {
  return getDetailWhisperOpacity(el) > 0.01;
}

function detailChartLoadingLabel(tab = state.detailTab) {
  return tab === 'load'
    ? bilingual('正在读取负载历史…', 'Loading load history…')
    : bilingual('正在读取 Ping 延迟…', 'Loading ping records…');
}

function renderDetailChartStatus() {
  const el = document.getElementById('detail-history-status');
  if (!el) return;
  const tab = state.detailTab;
  const isLoading = detailHistory?.[tab] === undefined;
  if (isLoading) {
    setDetailWhisper(el, detailChartLoadingLabel(tab));
  } else {
    el.textContent = historyStatus(tab);
  }
}

function bucketForColumn(buckets, column) {
  if (!buckets) return -1;
  return buckets.columns?.[column] ?? column;
}

function formatBucketTime(buckets, index) {
  if (index < 0) return "";
  const start = buckets.starts[index];
  const end = buckets.ends[index];
  return start === end ? fmtClock(start) : `${fmtClock(start)}–${fmtClock(end)}`;
}

function drawDetailSlatsChartCanvas() {
  const card = document.getElementById("detail-chart-card");
  const canvas = document.getElementById("detail-slats-canvas");
  const plotArea = document.getElementById("detail-plot-area");
  if (!card || !canvas || !plotArea) return;

  const node = state.nodes.find((n) => n.uuid === state.selectedNodeId);
  if (!node) return;

  // Use unscaled layout metrics (offsetWidth/offsetHeight) instead of getBoundingClientRect() so #detail-dialog's scale(0.95) entrance transform never under-sizes the canvas
  const W = card.offsetWidth;
  const visH = card.offsetHeight;
  const H = Math.ceil(Math.max(visH + 1, detailChartTransition.canvasMinHeight || 0));
  const actualPlotBoxTop = plotArea.offsetTop;
  const layoutPlotBoxTop = detailChartTransition.anchorPlotBoxTop ?? actualPlotBoxTop;
  const actualPlotBoxH = plotArea.offsetHeight;
  const layoutPlotBoxH = detailChartTransition.anchorPlotBoxH ?? actualPlotBoxH;
  const contentReveal = detailChartTransition.active ? detailChartTransition.contentReveal : 1;
  if (W < 20 || visH < 20 || actualPlotBoxH < 20) return;

  // Lock 1:1 CSS-pixel-to-DPR canvas sizing (and pre-allocated max height during transitions) so slats never stretch or reallocate mid-animation
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetPixelW = Math.round(W * dpr);
  const targetPixelH = Math.round(H * dpr);
  if (canvas.width !== targetPixelW) canvas.width = targetPixelW;
  if (canvas.height !== targetPixelH) canvas.height = targetPixelH;
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // Finer Micro Slats pitch (~22-24 vertical rows) for crisp multi-series legibility
  const slatW = 5.5;
  const slatH = 5.5;
  const gapX = 2.5;
  const gapY = 1.8;
  const roundness = 0.25;
  const cols = Math.max(24, Math.round(W / (slatW + gapX)));
  const pitchX = W / cols;
  const pitchY = slatH + gapY;
  const radius = Math.max(0.6, roundness * Math.min(slatW * 0.5, slatH * 0.5));

  // Top-anchor the Micro Slats grid (constant originY) so expanding/collapsing the card never shifts existing slats and always fills the full card height
  const originX = (pitchX - slatW) * 0.5;
  const originY = 2;
  const rows = Math.max(22, Math.ceil((H - originY + gapY) / pitchY) + 1);
  const waveRefH = 420;

  // Full-bleed left-to-right plot area spanning the entire card width (like Network & Traffic)
  const activeTab = detailChartTransition.overrideTab ?? state.detailTab;
  const isLoad = activeTab === "load";
  const history = detailChartTransition.overrideHistory !== null
    ? detailChartTransition.overrideHistory
    : detailHistory?.[activeTab];
  const pingLoadedCount = !isLoad && history?.series?.length ? history.series.length : 0;
  const hasPingExpand = !isLoad && pingLoadedCount > DETAIL_PING_COLLAPSED_COUNT;
  const padT = hasPingExpand ? 12 : 10;
  const padB = hasPingExpand ? 54 : 26;

  // Reserve a right-edge optical tick gutter matching Network & Traffic so Y-axis ticks and track micro-bars stay unobstructed.
  const tickCols = Math.min(7, Math.max(6, Math.ceil(50 / pitchX)));
  const plotColStart = 0;
  const plotCols = Math.max(16, cols - tickCols);
  const plotColEnd = plotCols - 1;
  const guideEndX = Math.max(0, originX + plotCols * pitchX - gapX + 4);

  const plotRowStart = Math.max(1, Math.ceil((layoutPlotBoxTop + padT - originY) / pitchY));
  const plotRowEnd = Math.min(rows - 2, Math.floor((layoutPlotBoxTop + layoutPlotBoxH - padB - slatH - originY) / pitchY));
  const plotRows = Math.max(12, plotRowEnd - plotRowStart + 1);

  const gridLeftX = 0;
  const gridRightX = guideEndX;
  const gridTopY = originY + plotRowStart * pitchY;
  let gridBottomY = originY + plotRowEnd * pitchY + slatH;

  if (!history || (!isLoad && !history.series.length)) {
    detailChartMeta = null;
    for (const id of ['detail-xticks', 'detail-yticks']) {
      const el = document.getElementById(id);
      el.replaceChildren();
      delete el.dataset.sig;
    }
    // Calm uniform dormant Micro Slats backdrop (no dashed guides) under loading, failed, or empty status text.
    const isDark = state.theme === "dark";
    const { rgb: dormantBaseRgb, alpha: dormantAlpha } = SLAT_GRID[state.theme];

    ctx.fillStyle = `rgba(${dormantBaseRgb[0]}, ${dormantBaseRgb[1]}, ${dormantBaseRgb[2]}, ${dormantAlpha.toFixed(4)})`;
    for (let c = 0; c < cols; c++) {
      for (let r = 0; r < rows; r++) {
        const x = originX + c * pitchX;
        const y = originY + r * pitchY;
        drawSlatRoundRect(ctx, x, y, slatW, slatH, radius);
        ctx.fill();
      }
    }

    fadeDetailSlats(ctx, W, visH, gridTopY, originY + plotRowEnd * pitchY + slatH, isDark);
    return;
  }
  const samples = isLoad ? history.sample(plotCols, node.ramTotal * 2 ** 30) : history.sample(plotCols);

  const isDark = state.theme === "dark";
  const { rgb: dormantBaseRgb, alpha: dormantAlpha, guide: guideColor } = SLAT_GRID[state.theme];

  // Restrained low-saturation Solid Glass multi-series palettes (CPU=CT sky blue, RAM=CM=--sg-success online green)
  const seriesPalettes = isDark
    ? {
        cpu: { base: [150, 196, 236], glint: [176, 218, 252], rim: "rgba(218, 240, 255, 0.56)" },
        ram: { base: [99, 186, 137], glint: [126, 210, 162], rim: "rgba(186, 242, 210, 0.56)" },
        ct: { base: [150, 196, 236], glint: [176, 218, 252], rim: "rgba(218, 240, 255, 0.56)" },
        cu: { base: [219, 165, 89], glint: [238, 192, 124], rim: "rgba(252, 226, 184, 0.56)" },
        cm: { base: [99, 186, 137], glint: [126, 210, 162], rim: "rgba(186, 242, 210, 0.56)" },
        loss: { rgb: [218, 114, 105], rim: "rgba(255, 198, 192, 0.62)" },
      }
    : {
        cpu: { base: [68, 118, 164], glint: [44, 90, 134], rim: "rgba(255, 255, 255, 0.52)" },
        ram: { base: [86, 168, 121], glint: [64, 146, 100], rim: "rgba(255, 255, 255, 0.52)" },
        ct: { base: [68, 118, 164], glint: [44, 90, 134], rim: "rgba(255, 255, 255, 0.52)" },
        cu: { base: [212, 154, 82], glint: [188, 130, 58], rim: "rgba(255, 255, 255, 0.52)" },
        cm: { base: [86, 168, 121], glint: [64, 146, 100], rim: "rgba(255, 255, 255, 0.52)" },
        loss: { rgb: [217, 107, 99], rim: "rgba(255, 255, 255, 0.58)" },
      };

  // Lock Load History's track geometry purely to plotRows so loading guides, CPU/RAM tracks, and X-axis never shift when Ping resolves
  const loadMidGapRows = 3;
  const loadTrackRows = Math.max(5, Math.floor((plotRows - loadMidGapRows) / 2));
  const unifiedRowEnd = Math.min(plotRowEnd, plotRowStart + loadTrackRows * 2 + loadMidGapRows - 1);

  if (isLoad) {
    // ---- Mode A: Full-Width Dual-Track Micro Slats (Top: CPU, Bottom: RAM) ----
    const midGapRows = loadMidGapRows;
    const trackRows = loadTrackRows;
    const cpuRowStart = plotRowStart;
    const cpuRowEnd = cpuRowStart + trackRows - 1;
    const gapRow = cpuRowEnd + 1;
    const gapRowY = originY + gapRow * pitchY;
    const ramRowStart = cpuRowEnd + midGapRows + 1;
    const ramRowEnd = unifiedRowEnd;
    const effRamRows = Math.max(5, ramRowEnd - ramRowStart + 1);

    const cpuTopY = originY + cpuRowStart * pitchY;
    const cpuBottomY = originY + cpuRowEnd * pitchY + slatH;
    const ramTopY = originY + ramRowStart * pitchY;
    const ramBottomY = originY + ramRowEnd * pitchY + slatH;
    gridBottomY = ramBottomY;

    const { cpu: cpuValues, ram: ramValues } = samples;
    const seriesDefs = [
      { label: "CPU", swatch: "var(--sg-series-cpu)", values: cpuValues, buckets: samples.buckets },
      { label: "RAM", swatch: "var(--sg-series-ram)", values: ramValues, buckets: samples.buckets },
    ];

    const cpuTops = cpuValues.map((v) => {
      if (v === null || v === 0) return cpuRowEnd + 1;
      const lit = Math.max(1, Math.round(Math.max(0.06, Math.min(1, v / 100)) * trackRows));
      return Math.max(cpuRowStart, cpuRowEnd - lit + 1);
    });
    const ramTops = ramValues.map((v) => {
      if (v === null || v === 0) return ramRowEnd + 1;
      const lit = Math.max(1, Math.round(Math.max(0.06, Math.min(1, v / 100)) * effRamRows));
      return Math.max(ramRowStart, ramRowEnd - lit + 1);
    });

    detailChartMeta = {
      mode: "load",
      W,
      H,
      plotBoxTop: actualPlotBoxTop,
      originX,
      originY,
      pitchX,
      pitchY,
      slatW,
      plotColStart,
      plotColEnd,
      plotCols,
      gridLeftX,
      gridRightX,
      gridTopY: cpuTopY,
      gridBottomY: ramBottomY,
      seriesDefs,
      unit: "%",
      history,
    };

    for (let c = 0; c < cols; c++) {
      const inPlot = c < plotCols;
      const pCol = c;
      const bucket = inPlot ? bucketForColumn(samples.buckets, pCol) : -1;
      const isLatest = inPlot && c === plotCols - 1;
      const isHovered = inPlot && detailChartHoverCol === pCol;

      for (let r = 0; r < rows; r++) {
        const x = originX + c * pitchX;
        const y = originY + r * pitchY;
        const cx = x + slatW * 0.5;
        const cy = y + slatH * 0.5;

        const isCpuHalf = r < gapRow;
        const inCpuTrack = r >= cpuRowStart && r <= cpuRowEnd;
        const inRamTrack = r >= ramRowStart && r <= ramRowEnd;

        const isCpuLit = inPlot && inCpuTrack && r >= cpuTops[bucket];
        const isRamLit = inPlot && inRamTrack && r >= ramTops[bucket];

        const { light, tint } = computeSlatWave(cx, cy, W, waveRefH);
        const leftEdgeFade = 0.78 + 0.22 * sgSmoothstep(2, 22, cx);
        const rightTickFade = 0.62 + 0.38 * sgSmoothstep(W - 2, W - 46, cx);

        const drawDormantLoadSlat = () => {
          drawSlatRoundRect(ctx, x, y, slatW, slatH, radius);
          let vertVis = 1;
          if (isCpuHalf) {
            vertVis = 0.28 + 0.72 * sgSmoothstep(6, cpuTopY + 4, cy);
          } else {
            const downFade = 0.28 + 0.72 * sgSmoothstep(gapRowY, ramTopY + 10, cy);
            const botFade = 0.28 + 0.72 * sgSmoothstep(visH - 2, ramBottomY + 4, cy);
            vertVis = downFade * botFade;
          }
          const edgeVis = vertVis * leftEdgeFade * rightTickFade;
          const effEdgeVis = 1 + (edgeVis - 1) * contentReveal;
          const hoverBoost = (inCpuTrack || inRamTrack) && isHovered ? 1.8 : 1;
          const alpha = (dormantAlpha * effEdgeVis * hoverBoost).toFixed(4);
          ctx.fillStyle = `rgba(${dormantBaseRgb[0]}, ${dormantBaseRgb[1]}, ${dormantBaseRgb[2]}, ${alpha})`;
          ctx.fill();
        };

        if (!(isCpuLit || isRamLit) || contentReveal < 0.995) {
          drawDormantLoadSlat();
        }
        if ((isCpuLit || isRamLit) && contentReveal > 0.01) {
          drawSlatRoundRect(ctx, x, y, slatW, slatH, radius);
          const pal = isCpuLit ? seriesPalettes.cpu : seriesPalettes.ram;
          const isCrest = isCpuLit ? r === cpuTops[bucket] : r === ramTops[bucket];
          const cr = Math.round(pal.base[0] + (pal.glint[0] - pal.base[0]) * tint);
          const cg = Math.round(pal.base[1] + (pal.glint[1] - pal.base[1]) * tint);
          const cb = Math.round(pal.base[2] + (pal.glint[2] - pal.base[2]) * tint);
          const boost = isHovered ? 0.14 : isLatest ? 0.06 : 0;
          const litEdgeAtten = isHovered ? 1 : (0.92 + 0.08 * leftEdgeFade) * (0.82 + 0.18 * rightTickFade);
          const baseAlpha = isCrest ? (isDark ? 0.86 : 0.82) : (isDark ? 0.62 + light * 0.18 : 0.58 + light * 0.18);
          const alpha = Math.min(0.96, (baseAlpha + boost) * litEdgeAtten * contentReveal).toFixed(3);
          ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
          ctx.fill();

          if (isCrest && contentReveal > 0.2) {
            ctx.save();
            ctx.globalAlpha = contentReveal;
            ctx.fillStyle = pal.rim;
            ctx.fillRect(x + radius, y, Math.max(1, slatW - radius * 2), 1);
            ctx.restore();
          }
        }
      }
    }

    // Transparent edge fade over outer text & ticks + separator band at gapRowY
    fadeDetailSlats(ctx, W, visH, Math.min(visH, cpuTopY + 4), Math.min(visH - 2, ramBottomY + 2), isDark, {
      start: gapRowY,
      end: Math.min(visH, ramTopY + 12),
      alphaScale: contentReveal,
    });

    // Dashed horizontal reference lines (100% / 50% / 0% per track) terminating at right tick gutter
    ctx.save();
    ctx.globalAlpha = contentReveal;
    ctx.strokeStyle = guideColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    [
      { top: cpuTopY, bot: cpuBottomY },
      { top: ramTopY, bot: ramBottomY },
    ].forEach((tr) => {
      [0, 0.5, 1].forEach((ratio) => {
        const gy = Math.round(tr.top + (tr.bot - tr.top) * (1 - ratio)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(guideEndX, gy);
        ctx.stroke();
      });
    });
    ctx.restore();

    // Update Y-axis ticks aligned on the right optical gutter: top tick keeps unit + 2x8px series bar, mid/base omit unit and step down in luminance
    const yTicksEl = document.getElementById("detail-yticks");
    if (yTicksEl) {
      const tickRows = [
        { top: cpuTopY, bot: cpuBottomY, swatch: "var(--sg-series-cpu)" },
        { top: ramTopY, bot: ramBottomY, swatch: "var(--sg-series-ram)" },
      ];
      const op = contentReveal < 0.995 ? ` opacity: ${contentReveal.toFixed(3)};` : "";
      const baseOp = ` opacity: ${(contentReveal * 0.72).toFixed(3)};`;
      const yHtml = tickRows
        .map((tr) =>
          [0, 0.5, 1]
            .map((ratio) => {
              const topPx = tr.top + (tr.bot - tr.top) * (1 - ratio) - actualPlotBoxTop;
              const val = Math.round(100 * ratio);
              if (ratio === 1) {
                return `<span class="absolute right-3.5 -translate-y-1/2 inline-flex items-center justify-end gap-1 text-right mono-num text-[9.5px] leading-none" style="top: ${topPx.toFixed(1)}px; color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);${op}"><span class="h-[8px] w-[2px] shrink-0 rounded-full" style="background: ${tr.swatch}; opacity: 0.85;" aria-hidden="true"></span><span>${val}%</span></span>`;
              }
              const toneStyle = ratio === 0 ? baseOp : op;
              return `<span class="absolute right-3.5 -translate-y-1/2 text-right mono-num text-[9.5px] leading-none" style="top: ${topPx.toFixed(1)}px; color: var(--sg-subtle-fg); text-shadow: var(--sg-tick-shadow);${toneStyle}">${val}</span>`;
            })
            .join("")
        )
        .join("");
      if (yTicksEl.dataset.sig !== yHtml) {
        yTicksEl.dataset.sig = yHtml;
        yTicksEl.innerHTML = yHtml;
      }
    }
  } else {
    // ---- Mode B: Dynamic N-Track Separated Micro Slats Ping + L1 Packet Loss (1 deleted blank row between tracks) ----
    const allSeriesDefs = pingSeries(samples.series);
    const maxY = Math.max(120, Math.ceil(Math.max(...allSeriesDefs.map(series => series.maxLatency ?? 0)) / 40) * 40);
    const focus = detailChartTransition.overrideTab === null ? state.detailPingFocus : detailChartTransition.overridePingFocus;
    const focusIdx = focus >= 0 && focus < allSeriesDefs.length ? focus : -1;
    const expandProgress = hasPingExpand
      ? (detailChartTransition.active ? detailChartTransition.pingExpandProgress : (state.detailPingExpanded ? 1 : 0))
      : 0;
    const showExtraTracks = hasPingExpand && focusIdx < 0 && expandProgress > 0.001;
    const visibleSeries = focusIdx >= 0
      ? [allSeriesDefs[focusIdx]]
      : (hasPingExpand && !showExtraTracks ? allSeriesDefs.slice(0, DETAIL_PING_COLLAPSED_COUNT) : allSeriesDefs);
    const trackCount = visibleSeries.length;

    let tracks = [];
    const gapRowAlpha = new Map();

    if (trackCount === 1) {
      // Lock single-track Ping bottom row to unifiedRowEnd (exact same height & X-axis position as Load History)
      const soloRowEnd = unifiedRowEnd;
      tracks = [
        {
          ...visibleSeries[0],
          rStart: plotRowStart,
          rEnd: soloRowEnd,
          rCount: Math.max(6, soloRowEnd - plotRowStart + 1),
          alpha: contentReveal,
        },
      ];
    } else {
      // N tracks separated by 1 blank row (fixed 9 rows per track when expandable so tracks 1 & 2 never resize on expand/collapse)
      const gapRows = 1;
      const trackRows = hasPingExpand
        ? DETAIL_PING_TRACK_ROWS
        : Math.max(5, Math.floor((plotRows - gapRows * (trackCount - 1)) / trackCount));
      for (let i = 0; i < trackCount; i++) {
        const rStart = plotRowStart + i * (trackRows + gapRows);
        const rEnd = !hasPingExpand && i === trackCount - 1
          ? Math.min(plotRowEnd, rStart + trackRows - 1)
          : rStart + trackRows - 1;
        const topY = originY + rStart * pitchY;
        const botY = originY + rEnd * pitchY + slatH;
        tracks.push({
          ...visibleSeries[i],
          rStart,
          rEnd,
          rCount: Math.max(4, rEnd - rStart + 1),
          topY,
          botY,
          alpha: contentReveal,
        });
      }
    }

    tracks.forEach((tr) => {
      tr.topY = tr.topY ?? (originY + tr.rStart * pitchY);
      tr.botY = tr.botY ?? (originY + tr.rEnd * pitchY + slatH);
      tr.tops = tr.values.map((v, idx) => {
        if (tr.losses[idx] >= 100 || v === null) return -1;
        const norm = Math.max(0.05, Math.min(1, v / maxY));
        const lit = Math.max(1, Math.round(norm * tr.rCount));
        return Math.max(tr.rStart, tr.rEnd - lit + 1);
      });
    });

    const lastTrackBotY = tracks[tracks.length - 1].botY;
    const collapsedAnchorBotY = tracks[Math.min(DETAIL_PING_COLLAPSED_COUNT, tracks.length) - 1].botY;
    // Interpolate gridBottomY strictly with eased expandProgress so X-axis ticks and bottom boundary arrive smoothly with zero last-frame snap
    gridBottomY = showExtraTracks
      ? collapsedAnchorBotY + (lastTrackBotY - collapsedAnchorBotY) * expandProgress
      : lastTrackBotY;
    const curPlotLimitY = gridBottomY;
    const gridPlotH = gridBottomY - gridTopY;

    if (showExtraTracks && tracks.length > DETAIL_PING_COLLAPSED_COUNT) {
      const fade = sgSmoothstep(0, 1, expandProgress);
      for (let i = DETAIL_PING_COLLAPSED_COUNT; i < tracks.length; i++) {
        const tr = tracks[i];
        const uncover = sgSmoothstep(tr.topY, tr.botY, curPlotLimitY);
        tr.alpha = uncover * (0.25 + 0.75 * fade) * contentReveal;
      }
    }
    if (tracks.length > 1) {
      for (let i = 0; i < tracks.length - 1; i++) {
        const sepAlpha = Math.min(tracks[i].alpha, tracks[i + 1].alpha);
        if (sepAlpha > 0.001) {
          gapRowAlpha.set(tracks[i].rEnd + 1, sepAlpha);
        }
      }
    }

    detailChartMeta = {
      mode: "ping",
      W,
      H,
      plotBoxTop: actualPlotBoxTop,
      originX,
      originY,
      pitchX,
      pitchY,
      slatW,
      plotColStart,
      plotColEnd,
      plotCols,
      gridLeftX: 0,
      gridRightX: W,
      gridTopY,
      gridBottomY,
      seriesDefs: tracks.filter((tr) => tr.alpha > 0.5),
      unit: "ms",
      history,
    };

    const lossPal = seriesPalettes.loss;

    for (let c = 0; c < cols; c++) {
      const inPlot = c < plotCols;
      const pCol = c;
      const isLatest = inPlot && c === plotCols - 1;
      const isHovered = inPlot && detailChartHoverCol === pCol;

      for (let r = 0; r < rows; r++) {
        // Separator row smoothly fades out as the track below reveals (zero sudden pop)
        const sepDelete = gapRowAlpha.get(r) ?? 0;
        if (sepDelete >= 0.995) continue;

        const x = originX + c * pitchX;
        const y = originY + r * pitchY;
        const cx = x + slatW * 0.5;
        const cy = y + slatH * 0.5;

        let activeTr = null;
        for (let tIdx = 0; tIdx < tracks.length; tIdx++) {
          if (r >= tracks[tIdx].rStart && r <= tracks[tIdx].rEnd) {
            activeTr = tracks[tIdx];
            break;
          }
        }

        const { light, tint } = computeSlatWave(cx, cy, W, waveRefH);
        const leftEdgeFade = 0.78 + 0.22 * sgSmoothstep(2, 22, cx);
        const rightTickFade = 0.62 + 0.38 * sgSmoothstep(W - 2, W - 46, cx);

        const trAlpha = activeTr ? activeTr.alpha : 0;
        const canDrawLit = inPlot && Boolean(activeTr) && trAlpha > 0.01 && (!showExtraTracks || y + slatH <= curPlotLimitY + 1);

        // Always draw dormant background slat first when the track is fading in/out so background never blinks dark
        if (!canDrawLit || trAlpha < 0.995) {
          drawSlatRoundRect(ctx, x, y, slatW, slatH, radius);
          const topVis = 0.28 + 0.72 * sgSmoothstep(6, gridTopY + 4, cy);
          const bottomVis = 0.28 + 0.72 * sgSmoothstep(visH - 2, gridBottomY + 4, cy);
          const edgeVis = topVis * leftEdgeFade * bottomVis * rightTickFade;
          const effEdgeVis = 1 + (edgeVis - 1) * contentReveal;
          const hoverBoost = activeTr && trAlpha > 0.5 && isHovered ? 1.8 : 1;
          const alpha = (dormantAlpha * effEdgeVis * hoverBoost * (1 - sepDelete)).toFixed(4);
          ctx.fillStyle = `rgba(${dormantBaseRgb[0]}, ${dormantBaseRgb[1]}, ${dormantBaseRgb[2]}, ${alpha})`;
          ctx.fill();
        }

        if (canDrawLit) {
          const bucket = bucketForColumn(activeTr.buckets, pCol);
          const loss = activeTr.losses[bucket];
          const topRow = activeTr.tops[bucket];
          const boost = isHovered ? 0.14 : isLatest ? 0.06 : 0;
          const litEdgeAtten = isHovered ? 1 : (0.90 + 0.10 * leftEdgeFade) * (0.82 + 0.18 * rightTickFade);

          if (loss >= 100) {
            // L1 Full 100% Packet Loss (Timeout): translucent red outage column + bright red top cap
            drawSlatRoundRect(ctx, x, y, slatW, slatH, radius);
            const isTopCap = r === activeTr.rStart;
            const baseAlpha = isTopCap
              ? (isDark ? 0.90 : 0.86)
              : (isDark ? 0.22 + light * 0.08 : 0.18 + light * 0.08);
            const alpha = Math.min(0.96, (baseAlpha + boost * (isTopCap ? 1 : 0.45)) * litEdgeAtten * trAlpha).toFixed(3);
            ctx.fillStyle = `rgba(${lossPal.rgb[0]}, ${lossPal.rgb[1]}, ${lossPal.rgb[2]}, ${alpha})`;
            ctx.fill();
            if (isTopCap && trAlpha > 0.2) {
              ctx.save();
              ctx.globalAlpha = trAlpha;
              ctx.fillStyle = lossPal.rim;
              ctx.fillRect(x + radius, y, Math.max(1, slatW - radius * 2), 1);
              ctx.restore();
            }
            continue;
          }

          if (topRow >= 0 && r >= topRow) {
            drawSlatRoundRect(ctx, x, y, slatW, slatH, radius);
            const isCrest = r === topRow;
            if (loss > 0 && isCrest) {
              // L1 Partial Packet Loss: keep latency bar intact, flag top crest slat in semantic red
              const alpha = Math.min(0.96, ((isDark ? 0.90 : 0.86) + boost) * litEdgeAtten * trAlpha).toFixed(3);
              ctx.fillStyle = `rgba(${lossPal.rgb[0]}, ${lossPal.rgb[1]}, ${lossPal.rgb[2]}, ${alpha})`;
              ctx.fill();
              if (trAlpha > 0.2) {
                ctx.save();
                ctx.globalAlpha = trAlpha;
                ctx.fillStyle = lossPal.rim;
                ctx.fillRect(x + radius, y, Math.max(1, slatW - radius * 2), 1);
                ctx.restore();
              }
            } else {
              // Style A solid Micro Slats latency bar
              const pal = seriesPalettes[activeTr.key];
              const cr = Math.round(pal.base[0] + (pal.glint[0] - pal.base[0]) * tint);
              const cg = Math.round(pal.base[1] + (pal.glint[1] - pal.base[1]) * tint);
              const cb = Math.round(pal.base[2] + (pal.glint[2] - pal.base[2]) * tint);
              const baseAlpha = isCrest ? (isDark ? 0.86 : 0.82) : (isDark ? 0.62 + light * 0.18 : 0.58 + light * 0.18);
              const alpha = Math.min(0.96, (baseAlpha + boost) * litEdgeAtten * trAlpha).toFixed(3);
              ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
              ctx.fill();
              if (isCrest && trAlpha > 0.2) {
                ctx.save();
                ctx.globalAlpha = trAlpha;
                ctx.fillStyle = pal.rim;
                ctx.fillRect(x + radius, y, Math.max(1, slatW - radius * 2), 1);
                ctx.restore();
              }
            }
            continue;
          }
          if (trAlpha >= 0.995) {
            drawSlatRoundRect(ctx, x, y, slatW, slatH, radius);
            const topVis = 0.28 + 0.72 * sgSmoothstep(6, gridTopY + 4, cy);
            const bottomVis = 0.28 + 0.72 * sgSmoothstep(visH - 2, gridBottomY + 4, cy);
            const edgeVis = topVis * leftEdgeFade * bottomVis * rightTickFade;
            const hoverBoost = isHovered ? 1.8 : 1;
            const alpha = (dormantAlpha * edgeVis * hoverBoost).toFixed(4);
            ctx.fillStyle = `rgba(${dormantBaseRgb[0]}, ${dormantBaseRgb[1]}, ${dormantBaseRgb[2]}, ${alpha})`;
            ctx.fill();
          }
        }
      }
    }

    // Transparent edge fade over outer text & ticks
    fadeDetailSlats(ctx, W, visH, Math.min(visH, gridTopY + 4), Math.min(visH - 2, gridBottomY + 2), isDark);

    // Dashed reference guides terminating at the right optical tick gutter
    ctx.save();
    ctx.strokeStyle = guideColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    if (tracks.length === 1) {
      ctx.globalAlpha = tracks[0].alpha;
      [0, 0.25, 0.5, 0.75, 1].forEach((ratio) => {
        const gy = Math.round(gridTopY + gridPlotH * (1 - ratio)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(guideEndX, gy);
        ctx.stroke();
      });
    } else {
      tracks.forEach((tr) => {
        if (tr.alpha <= 0.02) return;
        ctx.globalAlpha = tr.alpha;
        [tr.topY, tr.botY].forEach((gy) => {
          if (showExtraTracks && gy > curPlotLimitY + 1) return;
          const yLine = Math.round(gy) + 0.5;
          ctx.beginPath();
          ctx.moveTo(0, yLine);
          ctx.lineTo(guideEndX, yLine);
          ctx.stroke();
        });
      });
    }
    ctx.restore();

    // Update Y-axis ticks aligned on the right optical gutter: top tick keeps unit + 2x8px series bar, lower ticks omit unit and step down in luminance
    const yTicksEl = document.getElementById("detail-yticks");
    if (yTicksEl) {
      let yHtml = "";
      if (tracks.length === 1) {
        const solo = tracks[0];
        const op = solo.alpha < 0.995 ? ` opacity: ${solo.alpha.toFixed(3)};` : "";
        const baseOp = ` opacity: ${(solo.alpha * 0.72).toFixed(3)};`;
        yHtml = [0, 0.25, 0.5, 0.75, 1]
          .map((ratio) => {
            const topPx = gridTopY + gridPlotH * (1 - ratio) - actualPlotBoxTop;
            const val = Math.round(maxY * ratio);
            if (ratio === 1) {
              return `<span class="absolute right-3.5 -translate-y-1/2 inline-flex items-center justify-end gap-1 text-right mono-num text-[9.5px] leading-none" style="top: ${topPx.toFixed(1)}px; color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);${op}"><span class="h-[8px] w-[2px] shrink-0 rounded-full" style="background: ${solo.swatch}; opacity: 0.85;" aria-hidden="true"></span><span>${val}ms</span></span>`;
            }
            const toneStyle = ratio === 0 ? baseOp : op;
            return `<span class="absolute right-3.5 -translate-y-1/2 text-right mono-num text-[9.5px] leading-none" style="top: ${topPx.toFixed(1)}px; color: var(--sg-subtle-fg); text-shadow: var(--sg-tick-shadow);${toneStyle}">${val}</span>`;
          })
          .join("");
      } else {
        yHtml = tracks
          .filter((tr) => tr.alpha > 0.02 && (!showExtraTracks || tr.topY < curPlotLimitY - 4))
          .map((tr) => {
            const topPx = tr.topY - actualPlotBoxTop + 1;
            const botPx = tr.botY - actualPlotBoxTop - 9.5;
            const op = tr.alpha < 0.995 ? ` opacity: ${tr.alpha.toFixed(3)};` : "";
            const baseOp = ` opacity: ${(tr.alpha * 0.72).toFixed(3)};`;
            return `
              <span class="absolute right-3.5 inline-flex items-center justify-end gap-1 text-right mono-num text-[9px] leading-none" style="top: ${topPx.toFixed(1)}px; color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);${op}"><span class="h-[8px] w-[2px] shrink-0 rounded-full" style="background: ${tr.swatch}; opacity: 0.85;" aria-hidden="true"></span><span>${maxY}ms</span></span>
              <span class="absolute right-3.5 text-right mono-num text-[9px] leading-none" style="top: ${botPx.toFixed(1)}px; color: var(--sg-subtle-fg); text-shadow: var(--sg-tick-shadow);${baseOp}">0</span>
            `;
          })
          .join("");
      }
      if (yTicksEl.dataset.sig !== yHtml) {
        yTicksEl.dataset.sig = yHtml;
        yTicksEl.innerHTML = yHtml;
      }
    }
  }

  // Update X-axis ticks aligned directly under the plotted data range (up to guideEndX)
  const xTicksEl = document.getElementById("detail-xticks");
  if (xTicksEl) {
    const labels = Array.from({ length: 6 }, (_, i) => {
      const minutes = Math.round((history.endTime - history.startTime) * (5 - i) / (5 * 60_000));
      return i === 5 ? "Now" : minutes < 60 ? `-${minutes}m` : `-${Math.round(minutes / 60)}h`;
    });
    const topPx = gridBottomY - actualPlotBoxTop + 9;
    const insetX = 14;
    const rightEdge = Math.max(insetX + 40, Math.min(W - 14, guideEndX));
    const xOp = contentReveal < 0.995 ? ` opacity: ${contentReveal.toFixed(3)};` : "";
    const xHtml = labels
      .map((lb, idx, arr) => {
        const leftPx = insetX + (idx / (arr.length - 1)) * (rightEdge - insetX);
        const tx = idx === 0 ? "0%" : idx === arr.length - 1 ? "-100%" : "-50%";
        return `<span class="absolute mono-num text-[9.5px] leading-none" style="left: ${leftPx.toFixed(1)}px; top: ${topPx.toFixed(1)}px; transform: translateX(${tx}); color: var(--sg-subtle-fg); text-shadow: var(--sg-tick-shadow);${xOp}">${lb}</span>`;
      })
      .join("");
    if (xTicksEl.dataset.sig !== xHtml) {
      xTicksEl.dataset.sig = xHtml;
      xTicksEl.innerHTML = xHtml;
    }
  }
}

let detailNetMeta = null;
const detailNetHover = { clientX: null, clientY: 0, kind: null, col: -1 };

function drawDetailNetSlatsCanvas() {
  const canvas = document.getElementById("detail-net-canvas");
  const cell = document.getElementById("detail-net-cell");
  const node = state.nodes.find((n) => n.uuid === state.selectedNodeId);
  if (!canvas || !cell || !node) return;

  const setTxt = (id, txt) => {
    const el = document.getElementById(id);
    if (el && el.textContent !== txt) el.textContent = txt;
  };

  // Populate the labels before measuring: the first frame must use the same
  // line height and wrapping as a live redraw.
  for (const [direction, rate, total] of [
    ["up", node.online ? node.netOut : 0, node.totalUpGB],
    ["down", node.online ? node.netIn : 0, node.totalDownGB],
  ]) {
    const { value, unit } = formatRateParts(rate);
    setTxt(`dnet-${direction}-rate`, value);
    setTxt(`dnet-${direction}-unit`, unit);
    setTxt(`dnet-${direction}-total`, formatTrafficGB(total));
  }

  const W = cell.offsetWidth;
  const H = cell.offsetHeight;
  if (W < 20 || H < 20) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetPixelW = Math.round(W * dpr);
  const targetPixelH = Math.round(H * dpr);
  if (canvas.width !== targetPixelW) canvas.width = targetPixelW;
  if (canvas.height !== targetPixelH) canvas.height = targetPixelH;
  canvas.style.width = `${W}px`;
  canvas.style.height = `${H}px`;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);

  // Detail keeps its own square Micro Slats grid; only the time window is shared.
  const slatW = 5.5;
  const slatH = 5.5;
  const gapX = 2.5;
  const gapY = 1.8;
  const roundness = 0.25;
  const cols = Math.max(16, Math.round(W / (slatW + gapX)));
  const pitchX = W / cols;
  const pitchY = slatH + gapY;

  const rows = Math.max(22, Math.ceil((H + gapY) / pitchY) + 1);

  const totalGridH = rows * pitchY - gapY;
  const originX = (pitchX - slatW) * 0.5;
  const originY = (H - totalGridH) * 0.5;
  const radius = Math.max(0.6, roundness * Math.min(slatW * 0.5, slatH * 0.5));

  // Bars strictly above bottom timestamps (synced 1:1 with homepage Network & Traffic)
  const topHeaderEl = document.getElementById("dnet-top-header");
  const topClearY = topHeaderEl ? topHeaderEl.offsetTop + topHeaderEl.offsetHeight + 4 : 46;

  const downBaseRow = Math.max(
    14,
    Math.min(rows - 2, Math.floor((H - 25 - slatH - originY) / pitchY))
  );
  const downBaseLineY = originY + downBaseRow * pitchY + slatH;

  const upPlotMinY = topClearY + 12;
  const midBudgetPx = 54;
  const halfPlotPx = Math.max(4 * pitchY, (downBaseLineY - upPlotMinY - midBudgetPx) * 0.5);
  const upBaseRow = Math.max(
    6,
    Math.min(downBaseRow - 8, Math.floor((upPlotMinY + halfPlotPx - slatH - originY) / pitchY))
  );
  const upBaseLineY = originY + upBaseRow * pitchY + slatH;
  const downHeaderY = Math.round(upBaseLineY + 23);
  const downPlotMinY = downHeaderY + 30;
  const splitRow = upBaseRow + 3;

  const upAvailRows = Math.max(4, Math.floor((upBaseLineY - slatH - upPlotMinY) / pitchY) + 1);
  const downAvailRows = Math.max(4, Math.floor((downBaseLineY - slatH - downPlotMinY) / pitchY) + 1);
  const maxBarRows = Math.max(4, Math.min(upAvailRows, downAvailRows));

  const upBarTopY = originY + (upBaseRow - maxBarRows + 1) * pitchY;
  const upBarMidY = originY + (upBaseRow - Math.round(maxBarRows * 0.5) + 1) * pitchY;
  const downBarTopY = originY + (downBaseRow - maxBarRows + 1) * pitchY;
  const downBarMidY = originY + (downBaseRow - Math.round(maxBarRows * 0.5) + 1) * pitchY;

  // Reserve a right-edge optical tick gutter so lit bars never collide with Y-axis tick labels,
  // while dormant background slats continue full-bleed and fade softly behind the ticks.
  const tickCols = Math.min(5, Math.max(4, Math.ceil(38 / pitchX)));
  const plotCols = Math.max(12, cols - tickCols);
  const guideEndX = Math.max(0, originX + plotCols * pitchX - gapX + 4);

  const windowFrames = liveNetworkWindowForLayout(W);
  const { upSamples, downSamples, upTimes, downTimes, startLabel, endLabel, upMax, downMax } =
    sampleLiveNetworkWindow(netTelemetry.frames, windowFrames, plotCols, node.uuid);
  const isDark = state.theme === "dark";
  const grid = SLAT_GRID[state.theme];

  detailNetMeta = {
    cols, plotCols, upBaseRow, downBaseRow, splitRow, originX, originY, pitchX, pitchY, slatW,
    upSamples, downSamples, upTimes, downTimes, upBarTopY, downBarTopY, downHeaderY, rectW: W, rectH: H,
    hitOriginX: 0,
  };
  updateLiveNetworkHit(canvas, detailNetMeta, detailNetHover);

  const baseRgb = grid.rgb;
  const gridRgb = baseRgb.join(", ");
  const glintRgb = grid.glint;
  const rimColor = isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(255, 255, 255, 0.44)";

  for (let c = 0; c < cols; c++) {
    const inPlot = c < plotCols;
    const upVal = inPlot ? upSamples[c] : null;
    const downVal = inPlot ? downSamples[c] : null;
    const upLitCount = upVal > 0 ? Math.max(1, Math.round(Math.max(0.08, Math.min(1, upVal / upMax)) * maxBarRows)) : 0;
    const downLitCount = downVal > 0 ? Math.max(1, Math.round(Math.max(0.08, Math.min(1, downVal / downMax)) * maxBarRows)) : 0;
    const upTopLitRow = upBaseRow - upLitCount + 1;
    const downTopLitRow = downBaseRow - downLitCount + 1;
    const isLatest = inPlot && c === plotCols - 1;
    const isUpHovered = inPlot && detailNetHover.kind === "up" && detailNetHover.col === c;
    const isDownHovered = inPlot && detailNetHover.kind === "down" && detailNetHover.col === c;

    for (let r = 0; r < rows; r++) {
      const isUpHalf = r < splitRow;
      const isUpBar = inPlot && r <= upBaseRow && r >= upTopLitRow;
      const isDownBar = inPlot && r > splitRow && r <= downBaseRow && r >= downTopLitRow;
      const isLit = isUpBar || isDownBar;
      const topLitRow = isUpHalf ? upTopLitRow : downTopLitRow;
      const isHovered = isUpHalf ? (r <= upBaseRow && isUpHovered) : (r > splitRow && r <= downBaseRow && isDownHovered);

      const x = originX + c * pitchX;
      const y = originY + r * pitchY;
      const cx = x + slatW * 0.5;
      const cy = y + slatH * 0.5;
      const rightTickFade = 0.66 + 0.34 * sgSmoothstep(W - 2, W - 44, cx);
      const leftEdgeFade = 0.78 + 0.22 * sgSmoothstep(2, 22, cx);
      drawSlatRoundRect(ctx, x, y, slatW, slatH, radius);

      if (isLit) {
        const { light, tint } = computeSlatWave(cx, cy, W, H);
        const isCrest = r === topLitRow;
        const cr = Math.round(baseRgb[0] + (glintRgb[0] - baseRgb[0]) * tint);
        const cg = Math.round(baseRgb[1] + (glintRgb[1] - baseRgb[1]) * tint);
        const cb = Math.round(baseRgb[2] + (glintRgb[2] - baseRgb[2]) * tint);
        const boost = isHovered ? 0.18 : isLatest ? 0.06 : 0;
        const litEdgeAtten = isHovered ? 1 : (0.84 + 0.16 * rightTickFade) * (0.92 + 0.08 * leftEdgeFade);
        const baseAlpha = isCrest ? (isDark ? 0.72 : 0.68) : (isDark ? 0.42 + light * 0.22 : 0.36 + light * 0.22);
        const alpha = Math.min(0.88, (baseAlpha + boost) * litEdgeAtten).toFixed(3);
        ctx.fillStyle = `rgba(${cr}, ${cg}, ${cb}, ${alpha})`;
        ctx.fill();
        if (isCrest) {
          ctx.fillStyle = rimColor;
          ctx.fillRect(x + radius, y, Math.max(1, slatW - radius * 2), 1);
        }
      } else {
        const textFade = isUpHalf
          ? sgSmoothstep(8, Math.max(54, upBarTopY + 6), cy)
          : sgSmoothstep(downHeaderY - 4, Math.max(downHeaderY + 32, downBarTopY + 6), cy);
        const bottomFade = isUpHalf
          ? 0.30 + 0.70 * sgSmoothstep(upBaseLineY + 6, upBaseLineY - 2, cy)
          : 0.28 + 0.72 * sgSmoothstep(H - 2, downBaseLineY - 2, cy);
        const hoverBoost = isHovered ? 1.8 : 1;
        const alpha = (grid.alpha * (0.28 + 0.72 * textFade) * rightTickFade * leftEdgeFade * bottomFade * hoverBoost).toFixed(4);
        ctx.fillStyle = `rgba(${gridRgb}, ${alpha})`;
        ctx.fill();
      }
    }
  }

  fadeNetworkSlats(ctx, W, H, upBarTopY, upBaseLineY, downHeaderY, downBarTopY, downBaseLineY, isDark);

  ctx.save();
  ctx.strokeStyle = grid.guide;
  ctx.lineWidth = 1;
  ctx.setLineDash([2, 3]);
  for (const gy of [upBarTopY, upBarMidY, upBaseLineY, downBarTopY, downBarMidY, downBaseLineY]) {
    const yLine = Math.round(gy) + 0.5;
    ctx.beginPath();
    ctx.moveTo(0, yLine);
    ctx.lineTo(guideEndX, yLine);
    ctx.stroke();
  }
  ctx.restore();

  const setPos = (id, topPx) => {
    const el = document.getElementById(id);
    if (el) el.style.top = `${topPx}px`;
  };
  const safeUpMaxTop = Math.max(topClearY, upBarTopY - 11);
  const safeUpMidTop = Math.max(safeUpMaxTop + 13, upBarMidY - 11);
  const downHeaderEl = document.getElementById("dnet-down-header");
  const downClearY = downHeaderEl ? downHeaderY + Math.max(18, downHeaderEl.offsetHeight + 2) : downHeaderY + 18;
  const safeDownMaxTop = Math.max(downClearY, downBarTopY - 11);
  const safeDownMidTop = Math.max(safeDownMaxTop + 13, downBarMidY - 11);
  setPos("dnet-up-ymax-row", safeUpMaxTop);
  setPos("dnet-up-ymid-row", safeUpMidTop);
  const timeRightInset = W - guideEndX;
  positionLiveNetworkTimeRow(document.getElementById("dnet-up-x-row"), upBaseLineY, timeRightInset);
  setPos("dnet-down-header", downHeaderY);
  setPos("dnet-down-ymax-row", safeDownMaxTop);
  setPos("dnet-down-ymid-row", safeDownMidTop);
  positionLiveNetworkTimeRow(document.getElementById("dnet-down-x-row"), downBaseLineY, timeRightInset);
  setTxt("dnet-up-ymax", fmtRateTick(upMax));
  setTxt("dnet-up-ymid", fmtRateTick(upMax * 0.5));
  setTxt("dnet-up-xstart", startLabel);
  setTxt("dnet-up-xend", endLabel);
  setTxt("dnet-down-ymax", fmtRateTick(downMax));
  setTxt("dnet-down-ymid", fmtRateTick(downMax * 0.5));
  setTxt("dnet-down-xstart", startLabel);
  setTxt("dnet-down-xend", endLabel);
  showLiveNetworkTip("dnet-tip", detailNetMeta, detailNetHover);
}

function renderDetailSegments(attribute, options, selected, label, { titleTabs = false } = {}) {
  return renderSegmentedTabs({
    ariaLabel: label,
    listClass: "inline-flex h-9",
    attr: attribute,
    options,
    selected,
    titleTabs,
  });
}

function getDetailScrollEl() {
  const dialog = document.getElementById("detail-dialog");
  if (!dialog) return null;
  if (state.mobileAppMode) {
    return dialog.querySelector(".sg-detail-sheet-body") || dialog;
  }
  return dialog;
}

function renderDetailModal({ readoutsOnly = false, invoker } = {}) {
  const modal = document.getElementById("detail-modal");
  const dialog = document.getElementById("detail-dialog");
  const node = state.nodes.find((n) => n.uuid === state.selectedNodeId);
  if (!node) {
    closeDetailModal();
    return;
  }

  const prevScrollEl = modal.open ? getDetailScrollEl() : null;
  const prevScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;
  if (!readoutsOnly) {
    clearTimeout(detailCloseTimer);
    cancelDetailChartTransition();
    detailChartHoverCol = -1;
    detailNetHover.clientX = null;
    detailNetHover.kind = null;
    ensureDetailHistory(node);
  }
  const getLivePingCount = () => detailHistory?.ping?.series?.length;
  const pingCount = getLivePingCount();
  if (!readoutsOnly) {
    if (!detailHistory.hasPing) {
      state.detailTab = "load";
      state.detailPingFocus = -1;
      state.detailPingExpanded = false;
    } else if (pingCount !== undefined && state.detailPingFocus >= pingCount) {
      state.detailPingFocus = -1;
    }
    detailChartTransition.pingExpandProgress = state.detailPingExpanded ? 1 : 0;
  }
  const hasQuota = node.trafficLimitTB > 0;
  const quotaPct = hasQuota ? Math.min(100, (node.trafficUsedTB / node.trafficLimitTB) * 100) : 0;
  const quotaPctColor = quotaPct >= 95 ? "var(--sg-danger)" : quotaPct >= 85 ? "var(--sg-warn)" : "var(--sg-subtle-fg)";

  const isZh = state.lang === "zh-CN";
  const pingTipTitle = isZh ? "点击单独查看该线路（再次点击恢复全部）" : "Click to isolate route (click again to show all)";
  const buildDetailLegendHtml = () => {
    if (state.detailTab === "load") {
      const nodeData = state.nodes.find(({ uuid }) => uuid === node.uuid) ?? node;
      const { online, cpu, ramUsed, ramTotal } = nodeData;
      const ramPctVal = online && ramTotal > 0 ? (ramUsed / ramTotal * 100).toFixed(1) + "%" : "—";
      return `
      <div id="detail-load-legend" class="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]" style="color: var(--muted-foreground);">
        <span class="flex items-center gap-1.5"><span class="h-[7px] w-[7px] shrink-0 rounded-[1.5px]" style="background: var(--sg-series-cpu);"></span>CPU (%) · <strong class="mono-num" style="color: var(--foreground);">${online ? cpu.toFixed(1) + "%" : "—"}</strong></span>
        <span class="flex items-center gap-1.5"><span class="h-[7px] w-[7px] shrink-0 rounded-[1.5px]" style="background: var(--sg-series-ram);"></span>RAM (%) · <strong class="mono-num" style="color: var(--foreground);">${ramPctVal}</strong> ${online && ramTotal > 0 ? `<span class="mono-num text-[10.5px]" style="color: var(--sg-subtle-fg);">(${formatCapacity(ramUsed)} / ${formatCapacity(ramTotal)} GB)</span>` : ""}</span>
      </div>
      `;
    }
    const pf = state.detailPingFocus;
    const pingPreview = pingSeries(detailHistory?.ping?.series ?? []);
    if (!pingPreview.length) return "";
    // Always display all Ping test nodes in the top legend (never collapse legend items)
    // Pull wrapper left by 8px to cancel .sg-legend-chip's 7px padding + 1px border so the swatch X-axis aligns 1:1 with Load History
    const canIsolate = pingPreview.length > 1;
    return `
      <div class="-mx-2 flex w-[calc(100%+16px)] flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px]">
        ${pingPreview.map((sp, idx) => {
          const lossColor = sp.avgLoss >= 3 ? "var(--sg-danger)" : sp.avgLoss > 0 ? "var(--sg-warn)" : "var(--sg-subtle-fg)";
          const lossTxt = sp.avgLoss == null ? "—" : sp.avgLoss > 0
            ? (isZh ? `丢包 ${sp.avgLoss.toFixed(1)}%` : `${sp.avgLoss.toFixed(1)}% loss`)
            : (isZh ? "0% 丢包" : "0% loss");
          const latTxt = sp.latest?.value == null ? "—" : `${Math.round(sp.latest.value)}ms`;
          const inner = `
            <span class="h-[7px] w-[7px] shrink-0 rounded-[1.5px]" style="background: ${sp.swatch};"></span>
            <span class="min-w-0 break-words leading-[1.35]">${escapeHtml(sp.name)} · <strong class="mono-num whitespace-nowrap" style="color: var(--foreground);">${latTxt}</strong> · <span class="mono-num whitespace-nowrap" style="color: ${lossColor};">${lossTxt}</span></span>
          `;
          if (!canIsolate) {
            return `<span class="sg-legend-chip" style="cursor: default;">${inner}</span>`;
          }
          return `
            <button type="button" class="sg-legend-chip" data-ping-focus="${idx}" data-focused="${pf === idx}" data-muted="${pf >= 0 && pf !== idx}" title="${pingTipTitle}">
              ${inner}
            </button>
          `;
        }).join("")}
        ${pingPreview.some(sp => sp.recordTimesOnly)
          ? `<p class="basis-full px-2 text-muted-foreground">${bilingual(
            "未提供统计区间的序列仅显示记录时间；空白不代表探测缺失。",
            "Series without a reported interval show record times only. Blank columns do not indicate missed probes.",
          )}</p>` : ""}
      </div>
    `;
  };
  const legendHtml = buildDetailLegendHtml();
  const plotHeight = detailPlotHeight(state.detailTab, pingCount, state.detailPingExpanded);

  const hasBilling = Boolean(node.billingAmount || node.price) || node.expireDays !== null;
  const cycleLabel =
    node.billingCycleDays >= 360
      ? (isZh ? `年付 · ${node.billingCycleDays} 天` : `Yearly · ${node.billingCycleDays}d`)
      : node.billingCycleDays >= 85
        ? (isZh ? `季付 · ${node.billingCycleDays} 天` : `Quarterly · ${node.billingCycleDays}d`)
        : (isZh ? `月付 · ${node.billingCycleDays} 天` : `Monthly · ${node.billingCycleDays}d`);
  const expireBadgeColor =
    node.expireDays !== null && node.expireDays <= 0
      ? "var(--sg-danger)"
      : node.expireDays !== null && node.expireDays <= 7
        ? "var(--sg-warn)"
        : "var(--sg-subtle-fg)";
  const expireRemainTxt =
    node.expireDays === null
      ? ""
      : node.expireDays <= 0
        ? (isZh ? "已到期" : "Expired")
        : (isZh ? `剩 ${node.expireDays} 天` : `${node.expireDays}d left`);

  const sysRows = [];
  if (node.cpu_name) {
    sysRows.push([isZh ? "处理器" : "Processor", `<span class="block truncate" title="${escapeHtml(node.cpu_name)}">${escapeHtml(node.cpu_name)}</span>`]);
  }
  sysRows.push([
    isZh ? "核心" : "Cores",
    `<span class="mono-num">${
      node.physicalCores > 0
        ? (isZh ? `${node.cores} 逻辑 / ${node.physicalCores} 物理` : `${node.cores} Logical / ${node.physicalCores} Physical`)
        : (isZh ? `${node.cores} 核` : `${node.cores} Cores`)
    }</span>`,
  ]);
  if (node.os) {
    sysRows.push([isZh ? "操作系统" : "OS", `<span>${escapeHtml(node.os)}</span>`]);
  }
  if (node.kernel) {
    sysRows.push([isZh ? "内核" : "Kernel", `<span class="mono-num">${escapeHtml(node.kernel)}</span>`]);
  }
  if (node.arch || node.virt) {
    const archVirtVal = [node.arch, node.virt].filter(Boolean).join(" / ");
    const archVirtLbl = node.arch && node.virt
      ? (isZh ? "架构 / 虚拟化" : "Arch / Virt")
      : node.arch
        ? (isZh ? "架构" : "Arch")
        : (isZh ? "虚拟化" : "Virtualization");
    sysRows.push([archVirtLbl, `<span class="mono-num">${escapeHtml(archVirtVal)}</span>`]);
  }
  if (node.gpuName && node.gpuName !== "None") {
    sysRows.push(["GPU", `<span class="mono-num">${escapeHtml(node.gpuName)}</span>`]);
  }
  sysRows.push([
    node.swapTotalGB > 0 ? (isZh ? "内存 / 交换" : "RAM / Swap") : (isZh ? "内存" : "RAM"),
    `<span class="mono-num">${node.ramTotal > 0 ? `${formatCapacity(node.ramTotal)} GB` : "—"}${node.swapTotalGB > 0 ? ` / ${formatCapacity(node.swapTotalGB)} GB` : ""}</span>`,
  ]);
  sysRows.push([
    isZh ? "负载 1m / 5m / 15m" : "Load 1m / 5m / 15m",
    `<span class="mono-num">${node.online ? `${node.load.toFixed(2)} / ${node.load5.toFixed(2)} / ${node.load15.toFixed(2)}` : "—"}</span>`,
  ]);
  if (node.temp > 0) {
    sysRows.push([isZh ? "温度" : "Temp", `<span class="mono-num">${node.online ? `${node.temp.toFixed(1)}°C` : "—"}</span>`]);
  }
  sysRows.push([
    node.tags.length > 0 ? (isZh ? "分组 / 标签" : "Group / Tags") : (isZh ? "分组" : "Group"),
    `<span class="inline-flex flex-wrap items-center justify-end gap-1"><span style="color: var(--foreground);">${escapeHtml(formatNodeGroupsLabel(node))}</span>${node.tags.map(renderTag).join("")}</span>`,
  ]);

  const DETAIL_LOAD_ICON_SVG = `<svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></svg>`;
  const DETAIL_PING_ICON_SVG = `<svg aria-hidden="true" class="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.859a10 10 0 0 1 14 0"/><path d="M8.5 16.429a5 5 0 0 1 7 0"/></svg>`;
  const DETAIL_CPU_ICON_SVG = `<svg aria-hidden="true" class="sg-panel-title-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect width="16" height="16" x="4" y="4" rx="2"/><rect width="6" height="6" x="9" y="9" rx="1"/><path d="M15 2v2M15 20v2M2 15h2M2 9h2M20 15h2M20 9h2M9 2v2M9 20v2"/></svg>`;
  const DETAIL_BILLING_ICON_SVG = `<svg aria-hidden="true" class="sg-panel-title-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect width="20" height="14" x="2" y="5" rx="2"/><line x1="2" x2="22" y1="10" y2="10"/></svg>`;

  // Full-width 4-column Billing & Renewal card (ONLY rendered when logged in AND node has billing data; matches System Info shell + recessed well)
  const billingCardHtml = state.loggedIn && hasBilling
    ? renderDetailWellCard({
        title: isZh ? "续费信息" : "Billing & Renewal",
        iconSvg: DETAIL_BILLING_ICON_SVG,
        metaHtml: node.region ? `<span class="mono-num text-[10px]" style="color: var(--sg-subtle-fg);">${escapeHtml(node.region)}</span>` : "",
        shellClass: "mt-3.5",
        bodyClass: "grid grid-cols-2 gap-x-4 gap-y-3 px-3 py-2.5 sm:grid-cols-4",
        bodyHtml: `
            <div class="min-w-0">
              <div class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "续费周期" : "Cycle"}</div>
              <div class="mt-1 text-xs font-medium mono-num" style="color: var(--foreground);">${cycleLabel}</div>
            </div>
            <div class="min-w-0">
              <div class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "到期日" : "Expires"}</div>
              <div class="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-xs font-medium mono-num" style="color: var(--foreground);">
                <span>${escapeHtml(node.expiredDate || "—")}</span>
                ${expireRemainTxt ? `<span class="text-[10.5px] font-normal" style="color: ${expireBadgeColor};">${expireRemainTxt}</span>` : ""}
              </div>
            </div>
            <div class="min-w-0">
              <div class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "续费金额" : "Amount"}</div>
              <div class="mt-1 text-xs font-medium mono-num" style="color: var(--foreground);">${escapeHtml(formatPriceLabel(node.billingAmount || node.price) || "—")}</div>
            </div>
            <div class="min-w-0">
              <div class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "自动续期标记" : "Auto-Renewal"}</div>
              <div class="mt-1 inline-flex items-center gap-1.5 text-xs font-medium" style="color: ${node.autoRenewal ? "var(--foreground)" : "var(--muted-foreground)"};">
                <span class="h-[6px] w-[6px] shrink-0 rounded-[1.5px]" style="background: ${node.autoRenewal ? "var(--sg-success)" : "var(--sg-subtle-fg)"};"></span>
                <span>${node.autoRenewal ? (isZh ? "已标记" : "Enabled") : (isZh ? "未标记" : "Manual")}</span>
              </div>
            </div>
          `,
      })
    : "";

  const isPinned = isNodeFeatured(node);
  const detailPinActionHtml = state.loggedIn
    ? renderNodeBadge(`
        ${PIN_BTN_ICON_SVG}
        <span id="detail-pin-label">${isPinned ? (isZh ? "取消置顶" : "Unpin") : t("pinned")}</span>
      `, {
        classes: "sg-pin-btn cursor-pointer transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)",
        buttonAttrs: `id="btn-detail-pin" data-pinned="${isPinned}" title="${isPinned ? (isZh ? "取消置顶" : "Unpin server") : (isZh ? "置顶服务器" : "Pin server")}"`,
      })
    : (isPinned ? renderPinnedBadge(node.uuid) : "");

  const subtitleParts = [
    formatCityName(node.city),
    formatNodeGroupsLabel(node),
    [node.os, node.arch ? `(${node.arch})` : ""].filter(Boolean).join(" "),
  ].filter(Boolean);

  const staticLoadTitleHtml = `<h2 class="sg-detail-title h-9"><svg aria-hidden="true" class="sg-panel-title-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/></svg><span>${t("loadTab")}</span></h2>`;
  const buildChartHeaderLeft = () => detailHistory.hasPing
    ? renderDetailSegments("data-dtab", [["load", t("loadTab"), DETAIL_LOAD_ICON_SVG], ["ping", t("pingTab"), DETAIL_PING_ICON_SVG]], state.detailTab, isZh ? "图表类型" : "Chart type", { titleTabs: true })
    : staticLoadTitleHtml;

  const markup = `
    <div class="sg-detail-sheet-head">
      <div class="sg-sheet-handle-bar" aria-hidden="true"><span class="sg-sheet-handle"></span></div>
      <div class="sg-sheet-drag-head flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span class="inline-flex min-w-0 max-w-full items-center gap-2">
              ${renderFlagBadge(node.region, "lg")}
              <h1 id="detail-title" class="min-w-0 truncate text-[17px] font-semibold tracking-[-0.02em]">${escapeHtml(node.name)}</h1>
            </span>
            <span class="inline-flex shrink-0 items-center gap-2">
              ${renderNodeBadge(`
                <span aria-hidden="true" class="h-[6px] w-[6px] shrink-0 rounded-[1.5px] bg-current"></span>
                <span>${node.online === null ? "—" : node.online ? t("online") : t("offline")}</span>
              `, {
                classes: "sg-detail-presence",
                tone: node.online === null ? "text-muted-foreground" : node.online ? "text-(--sg-success)" : "text-(--sg-danger)",
              })}
              ${detailPinActionHtml}
            </span>
          </div>
          <div id="detail-subtitle" class="mt-1 truncate text-xs" style="color: var(--muted-foreground);">${escapeHtml(subtitleParts.join(" · "))}</div>
          ${node.public_remark ? `<div class="mt-0.5 truncate text-[11px]" style="color: var(--sg-subtle-fg);">${escapeHtml(node.public_remark)}</div>` : ""}
        </div>
        <div class="sg-detail-head-actions flex shrink-0 items-center gap-1">
          <button id="btn-copy-detail" type="button" data-tactile="result" data-slot="button" data-variant="ghost" class="sg-copy-btn inline-flex h-7 min-w-7 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" aria-label="${bilingual("复制链接", "Copy link")}" title="${bilingual("复制链接", "Copy link")}">
            <span class="sg-action-icon-stack" aria-hidden="true">
              <svg class="sg-copy-icon-link h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a4 4 0 0 0 5.7 0l3.6-3.6a4 4 0 0 0-5.7-5.7l-2 2M14 11a4 4 0 0 0-5.7 0l-3.6 3.6a4 4 0 0 0 5.7 5.7l2-2"/></svg>
              ${actionCheckIcon}
              <svg class="sg-copy-icon-fail h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/></svg>
            </span>
            <span class="sg-copy-label">${bilingual("复制链接", "Copy link")}</span>
            <span class="sg-copy-feedback" aria-hidden="true">${bilingual("已复制", "Copied")}</span>
          </button>
          <span id="detail-copy-status" role="status" class="sr-only"></span>
          <button id="btn-close-detail" type="button" data-slot="button" data-variant="ghost" aria-label="${bilingual("关闭", "Close")}" autofocus class="sg-touch-close rounded-lg cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) text-muted-foreground hover:bg-accent hover:text-foreground inline-flex h-7 w-7 shrink-0 items-center justify-center">
            <svg aria-hidden="true" class="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
    </div>

    <div class="sg-detail-sheet-body sg-scroll-thin">
    <div id="detail-kpis" class="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
      <div class="border rounded-md p-2.5">
        <div class="text-[11px]" style="color: var(--muted-foreground);">${isZh ? "在线时长" : "Uptime"}</div>
        <div class="mt-1 text-sm font-semibold mono-num" style="color: ${node.online ? "var(--foreground)" : "var(--muted-foreground)"};">${node.online === null ? "—" : node.online ? formatUptime(node.uptimeSec) : t("offline")}</div>
      </div>
      <div class="border rounded-md p-2.5">
        <div class="flex items-center gap-1.5 text-[11px]" style="color: var(--muted-foreground);">
          <span>${hasQuota ? (isZh ? "月流量配额" : "Monthly Quota") : (isZh ? "累计流量" : "Total Traffic")}</span>
          ${hasQuota ? `<span class="mono-num text-[10px]" style="color: ${quotaPctColor};">${Math.round(quotaPct)}%</span>` : ""}
        </div>
        <div class="mt-1 text-sm font-semibold mono-num">${hasQuota ? `${node.trafficUsedTB.toFixed(2)} / ${node.trafficLimitTB} TB` : formatTrafficGB(node.totalUpGB + node.totalDownGB)}</div>
      </div>
      <div class="border rounded-md p-2.5">
        <div class="text-[11px]" style="color: var(--muted-foreground);">Disk</div>
        <div class="mt-1 text-sm font-semibold mono-num">${node.hasTelemetry && node.diskTotal > 0 ? `${formatCapacity(node.diskUsed)} / ${formatCapacity(node.diskTotal)} GB` : "—"}</div>
      </div>
      <div class="border rounded-md p-2.5">
        <div class="text-[11px]" style="color: var(--muted-foreground);">TCP / UDP / Proc</div>
        <div class="mt-1 text-sm font-semibold mono-num">${node.tcp} / ${node.udp} / ${node.proc}</div>
      </div>
    </div>

    <div id="detail-chart-card" class="km-load-chart glass-panel relative mt-4 overflow-hidden rounded-lg">
      <canvas id="detail-slats-canvas" class="absolute top-0 left-0 block cursor-crosshair" aria-hidden="true"></canvas>
      <div class="relative z-10 px-4 pt-3.5 pb-0.5">
        <div class="sg-detail-chart-toolbar mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <div id="detail-chart-header-left" class="flex items-center">${buildChartHeaderLeft()}</div>
          ${renderDetailSegments("data-dhours", [[1, "1h"], [6, "6h"], [24, "24h"]], state.detailHours, isZh ? "时间范围" : "Time range")}
        </div>
        <div id="detail-legend-slot" class="sg-detail-legend-slot">${legendHtml}</div>
      </div>
      <div id="detail-plot-area" class="pointer-events-none relative z-10 w-full" style="height:${plotHeight}px">
        <span id="detail-history-status" class="pointer-events-none absolute inset-0 z-10 grid place-items-center pb-7 text-xs empty:hidden" role="status" style="color: var(--muted-foreground);"></span>
        <div id="detail-yticks" class="absolute inset-0"></div>
        <div id="detail-xticks" class="absolute inset-0"></div>
        <div id="detail-ping-expand-wrap" class="pointer-events-none absolute inset-x-0 bottom-2 z-20 flex justify-center empty:hidden"></div>
        <div id="detail-slats-tip" class="bg-popover pointer-events-none absolute z-20 hidden max-w-[calc(100%-16px)] flex-wrap items-center gap-y-0.5 rounded-sm px-2 py-1 mono-num text-[10px]"></div>
      </div>
    </div>

    <div class="mt-3.5 grid grid-cols-1 gap-3 md:grid-cols-[1.06fr_1.18fr]">
      <!-- Left Card: Node Network & Traffic Micro Slats Chart (1:1 synced with homepage Network & Traffic depth) -->
      <div id="detail-net-cell" class="glass-panel relative flex ${state.settings.card_density === "roomy" ? "min-h-[344px]" : "min-h-[320px]"} flex-col overflow-hidden rounded-lg">
        <canvas id="detail-net-canvas" class="absolute inset-0 block h-full w-full cursor-crosshair" aria-hidden="true"></canvas>

        <div id="dnet-top-header" class="pointer-events-none relative z-10 flex flex-col gap-1 px-4 pt-3.5">
          <div class="sg-detail-header flex-wrap">
            <h2 class="sg-detail-title h-8 shrink-0">
              <svg aria-hidden="true" class="sg-panel-title-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>
              <span>${isZh ? "网络与流量" : "Network & Traffic"}</span>
            </h2>
            <div class="flex flex-wrap items-center gap-x-2 gap-y-0.5 mono-num text-[10px]" style="color: var(--sg-subtle-fg);">
              <span class="whitespace-nowrap">↑ <strong id="dnet-up-total" class="font-medium" style="color: var(--foreground);"></strong></span>
              <span class="whitespace-nowrap">↓ <strong id="dnet-down-total" class="font-medium" style="color: var(--foreground);"></strong></span>
            </div>
          </div>
          <div id="dnet-up-header" class="flex items-baseline justify-between gap-2">
            <span class="whitespace-nowrap text-[10.5px]" style="color: var(--muted-foreground);">↑ ${isZh ? "上行" : "Upload"}</span>
            <span class="mono-num whitespace-nowrap text-[11.5px] font-semibold"><span id="dnet-up-rate"></span> <span id="dnet-up-unit" class="text-[9.5px] font-normal" style="color: var(--sg-subtle-fg);"></span></span>
          </div>
        </div>

        <div id="dnet-up-ymax-row" class="pointer-events-none absolute inset-x-0 z-10 px-3.5 text-right mono-num text-[9px] leading-tight" style="color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);"><span id="dnet-up-ymax"></span></div>
        <div id="dnet-up-ymid-row" class="pointer-events-none absolute inset-x-0 z-10 px-3.5 text-right mono-num text-[9px] leading-tight" style="color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);"><span id="dnet-up-ymid"></span></div>
        <div id="dnet-up-x-row" class="pointer-events-none absolute inset-x-0 z-10 flex items-center justify-between pl-3.5 mono-num text-[9px] leading-none" style="color: var(--sg-subtle-fg); text-shadow: var(--sg-tick-shadow);">
          <span id="dnet-up-xstart"></span>
          <span id="dnet-up-xend"></span>
        </div>

        <div id="dnet-down-header" class="pointer-events-none absolute inset-x-0 z-10 flex items-baseline justify-between gap-2 px-4">
          <span class="text-[10.5px]" style="color: var(--muted-foreground);">↓ ${isZh ? "下行" : "Download"}</span>
          <span class="mono-num text-[11.5px] font-semibold"><span id="dnet-down-rate"></span> <span id="dnet-down-unit" class="text-[9.5px] font-normal" style="color: var(--sg-subtle-fg);"></span></span>
        </div>

        <div id="dnet-down-ymax-row" class="pointer-events-none absolute inset-x-0 z-10 px-3.5 text-right mono-num text-[9px] leading-tight" style="color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);"><span id="dnet-down-ymax"></span></div>
        <div id="dnet-down-ymid-row" class="pointer-events-none absolute inset-x-0 z-10 px-3.5 text-right mono-num text-[9px] leading-tight" style="color: var(--sg-tick-fg); text-shadow: var(--sg-tick-shadow);"><span id="dnet-down-ymid"></span></div>
        <div id="dnet-down-x-row" class="pointer-events-none absolute inset-x-0 z-10 flex items-center justify-between pl-3.5 mono-num text-[9px] leading-none" style="color: var(--sg-subtle-fg); text-shadow: var(--sg-tick-shadow);">
          <span id="dnet-down-xstart"></span>
          <span id="dnet-down-xend"></span>
        </div>

        <div id="dnet-tip" class="bg-popover pointer-events-none absolute z-20 hidden rounded-sm px-1.5 py-0.5 mono-num text-[9.5px] whitespace-nowrap"></div>
      </div>

      ${renderDetailWellCard({
        title: isZh ? "系统信息" : "System Info",
        iconSvg: DETAIL_CPU_ICON_SVG,
        metaHtml: node.arch ? `<span class="mono-num text-[10px]" style="color: var(--sg-subtle-fg);">${escapeHtml(node.arch)}</span>` : "",
        shellClass: "sg-detail-system",
        bodyClass: "flex-1 space-y-0.5 p-1.5",
        bodyHtml: sysRows
          .map(
            ([k, v]) => `
                  <div class="sg-spec-row flex items-center justify-between gap-3 px-2 py-1.5 text-xs">
                    <span class="shrink-0" style="color: var(--muted-foreground);">${k}</span>
                    <span class="min-w-0 text-right font-medium" style="color: var(--foreground);">${v}</span>
                  </div>
                `
          )
          .join(""),
      })}
    </div>

    ${billingCardHtml}
    </div>
  `;

  if (readoutsOnly) {
    // Keep the chart, focus, and copy state intact when bootstrap telemetry arrives.
    const next = document.createElement("template");
    next.innerHTML = markup;
    for (const selector of [".sg-detail-presence", "#detail-subtitle", "#detail-kpis", ".sg-detail-system"]) {
      morphdom(dialog.querySelector(selector), next.content.querySelector(selector));
    }
    const liveLegend = dialog.querySelector("#detail-load-legend");
    const nextLegend = next.content.querySelector("#detail-load-legend");
    if (liveLegend && nextLegend) morphdom(liveLegend, nextLegend, { childrenOnly: true });
    return;
  }
  dialog.innerHTML = markup;

  if (!modal.open) {
    modal.removeAttribute("data-dragging");
    modal.style.removeProperty("--sg-sheet-backdrop");
    dialog.style.transition = "";
    dialog.style.transform = "";
    modal.setAttribute("data-open", "false");
    openNativeSheetDialog(modal, invoker ?? document.getElementById("search-input"));
    syncMobileOverlayState();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (state.selectedNodeId && modal.open) {
          modal.setAttribute("data-open", "true");
        }
      });
    });
  } else {
    modal.setAttribute("data-open", "true");
    syncMobileOverlayState();
    if (modal.hasAttribute("aria-modal")) syncStageBackgroundInert();
    const nextScrollEl = getDetailScrollEl();
    if (prevScrollTop && nextScrollEl) nextScrollEl.scrollTop = prevScrollTop;
  }

  const detailCanvas = document.getElementById("detail-slats-canvas");
  const detailTip = document.getElementById("detail-slats-tip");
  if (detailCanvas && detailTip) {
    detailCanvas.addEventListener("mousemove", (evt) => {
      const meta = detailChartMeta;
      if (!meta || detailChartTransition.overrideTab !== null) {
        detailTip.classList.add("hidden");
        detailTip.classList.remove("inline-flex");
        return;
      }
      const r = detailCanvas.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return;
      const mx = ((evt.clientX - r.left) * meta.W) / r.width;
      const my = ((evt.clientY - r.top) * meta.H) / r.height;
      const inY = my >= meta.gridTopY - 8 && my <= meta.gridBottomY + 8;

      let activeIdx = -1;
      let anchorX = mx;

      if (inY && mx >= 0 && mx <= meta.W) {
        const c = Math.floor(mx / meta.pitchX);
        if (c >= meta.plotColStart && c <= meta.plotColEnd) {
          activeIdx = c - meta.plotColStart;
          anchorX = meta.originX + c * meta.pitchX + meta.slatW * 0.5;
        }
      }

      if (activeIdx >= 0) {
        if (detailChartHoverCol !== activeIdx) {
          detailChartHoverCol = activeIdx;
          drawDetailSlatsChartCanvas();
        }
        const inspected = meta.seriesDefs.map(series => ({
          series,
          index: bucketForColumn(series.buckets, activeIdx),
        }));
        const ranges = inspected.map(({ series, index }) =>
          series.values[index] != null || series.losses?.[index] != null ? formatBucketTime(series.buckets, index) : "");
        const commonRange = ranges.every(range => range === ranges[0]) ? ranges[0] : "";
        const { startTime, endTime } = meta.history;
        const timeTxt = commonRange || fmtClock(startTime + (activeIdx + 0.5) * (endTime - startTime) / meta.plotCols);
        const itemsHtml = inspected.map(({ series: s, index }, i) => {
          const v = s.values[index];
          const loss = s.losses?.[index];
          const timedOut = loss >= 100;
          const value = timedOut
            ? bilingual("超时 100%", "Timeout 100%")
            : v == null ? "—" : meta.unit === "%" ? `${v.toFixed(1)}%` : `${Math.round(v)}ms`;
          const lossSuffix = !timedOut && loss > 0
            ? ` <span style="color:var(--sg-danger);">(${bilingual("丢包", "loss")} ${loss.toFixed(1)}%)</span>`
            : "";
          const color = timedOut ? "var(--sg-danger)" : s.swatch;
          const range = !commonRange && ranges[i] ? ` <span style="color:var(--sg-subtle-fg);">${ranges[i]}</span>` : "";
          return `<span class="inline-flex items-center gap-1"><span class="inline-block h-[6px] w-[6px] rounded-[1.5px]" style="background:${color};"></span><span style="color:var(--muted-foreground);">${escapeHtml(s.label)}</span> <strong${timedOut ? ` style="color:${color};"` : ""}>${value}</strong>${lossSuffix}${range}</span>`;
        }).join('<span class="mx-1 opacity-40">·</span>');
        detailTip.innerHTML = `<span style="color:var(--sg-subtle-fg);">${timeTxt}</span><span class="mx-1.5 opacity-40">|</span>${itemsHtml}`;
        detailTip.style.transform = "none";
        detailTip.classList.remove("hidden");
        detailTip.classList.add("inline-flex");
        const tipW = detailTip.offsetWidth || 160;
        const preferredLeft = anchorX > meta.W * 0.56 ? anchorX - tipW - 6 : anchorX + 6;
        const clampedLeft = Math.max(8, Math.min(meta.W - tipW - 8, preferredLeft));
        detailTip.style.left = `${Math.round(clampedLeft)}px`;
        detailTip.style.top = `${Math.max(4, Math.round(meta.gridTopY - meta.plotBoxTop - 2))}px`;
      } else if (detailChartHoverCol !== -1) {
        detailChartHoverCol = -1;
        detailTip.classList.add("hidden");
        detailTip.classList.remove("inline-flex");
        drawDetailSlatsChartCanvas();
      }
    });
    detailCanvas.addEventListener("mouseleave", () => {
      if (detailChartHoverCol !== -1) {
        detailChartHoverCol = -1;
        drawDetailSlatsChartCanvas();
      }
      detailTip.classList.add("hidden");
      detailTip.classList.remove("inline-flex");
    });
  }

  const dnetCanvas = document.getElementById("detail-net-canvas");
  if (dnetCanvas) bindLiveNetworkHover(dnetCanvas, detailNetHover, () => detailNetMeta, drawDetailNetSlatsCanvas);

  const legendSlotEl = document.getElementById("detail-legend-slot");

  const syncPingFocusChipAttrs = () => {
    const pf = state.detailPingFocus;
    dialog.querySelectorAll("[data-ping-focus]").forEach((chip) => {
      const cIdx = Number(chip.getAttribute("data-ping-focus"));
      chip.setAttribute("data-focused", String(pf === cIdx));
      chip.setAttribute("data-muted", String(pf >= 0 && pf !== cIdx));
    });
  };

  const bindPingFocusButtons = () => {
    dialog.querySelectorAll("[data-ping-focus]").forEach((b) => {
      b.addEventListener("click", () => {
        const idx = Number(b.getAttribute("data-ping-focus"));
        const nextFocus = state.detailPingFocus === idx ? -1 : idx;
        const card = document.getElementById("detail-chart-card");
        const plotArea = document.getElementById("detail-plot-area");
        const wasExpanded = state.detailPingExpanded && state.detailPingFocus < 0;
        const fromExpand = detailChartTransition.active
          ? detailChartTransition.pingExpandProgress
          : (wasExpanded ? 1 : 0);
        const fromLegendH = legendSlotEl ? (legendSlotEl.offsetHeight || 24) : 24;
        const fromPlotH = plotArea ? (plotArea.offsetHeight || DETAIL_PLOT_BASE_HEIGHT) : DETAIL_PLOT_BASE_HEIGHT;
        const fromCardH = card ? (card.offsetHeight || 290) : 290;
        const fromDialogH = dialog.offsetHeight;
        const fromDialogScrollH = dialog.scrollHeight;

        state.detailPingFocus = nextFocus;
        syncPingFocusChipAttrs();
        renderDetailPingExpandButton();
        detailChartHoverCol = -1;
        if (detailTip) {
          detailTip.classList.add("hidden");
          detailTip.classList.remove("inline-flex");
        }

        const toPlotH = detailPlotHeight("ping", getLivePingCount() ?? 0, state.detailPingExpanded);
        const toExpand = state.detailPingExpanded && nextFocus < 0 ? 1 : 0;
        if (card && plotArea && legendSlotEl && (Math.abs(toPlotH - fromPlotH) >= 1 || fromExpand !== toExpand)) {
          runDetailChartAnimation({
            fromLegendH,
            toLegendH: fromLegendH,
            fromPlotH,
            toPlotH,
            fromCardH,
            fromDialogH,
            fromDialogScrollH,
            fromExpand,
            toExpand,
            fromReveal: 0,
            toReveal: 1,
            ease: DETAIL_EXPAND_EASE,
            duration: 380,
            animateChevron: true,
            fadeLegend: false,
            anchorPlotBoxTop: plotArea.offsetTop,
            anchorPlotBoxH: toPlotH,
          });
        } else {
          cancelDetailChartTransition();
          drawDetailSlatsChartCanvas();
        }
      });
    });
  };

  const measureLegendHeight = (html) => {
    if (!legendSlotEl) return 24;
    const probe = document.createElement("div");
    probe.className = legendSlotEl.className;
    probe.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;box-sizing:border-box;width:${legendSlotEl.offsetWidth}px;height:auto;margin-inline:0;`;
    probe.innerHTML = html;
    legendSlotEl.parentElement.appendChild(probe);
    const h = Math.max(24, probe.offsetHeight);
    probe.remove();
    return h;
  };

  const renderDetailPingExpandButton = () => {
    const wrap = document.getElementById("detail-ping-expand-wrap");
    if (!wrap) return;
    const livePingCount = detailHistory?.ping?.series?.length ?? 0;
    if (state.detailTab !== "ping" || livePingCount <= DETAIL_PING_COLLAPSED_COUNT) {
      wrap.replaceChildren();
      return;
    }
    const expanded = Boolean(state.detailPingExpanded) && state.detailPingFocus < 0;
    const labelTxt = expanded
      ? (isZh ? "收起" : "Collapse")
      : (isZh ? `展开全部 ${livePingCount} 条` : `Show all ${livePingCount}`);
    const titleTxt = expanded
      ? (isZh ? "收起其余测速节点" : "Collapse routes")
      : (isZh ? `展开全部 ${livePingCount} 个测速节点` : `Expand all ${livePingCount} routes`);
    let btn = document.getElementById("btn-detail-ping-expand");
    if (!btn) {
      wrap.innerHTML = `
        <button id="btn-detail-ping-expand" type="button" class="sg-ping-expand-btn pointer-events-auto" aria-expanded="${expanded}" aria-controls="detail-plot-area" title="${titleTxt}">
          <span id="detail-ping-expand-label">${labelTxt}</span>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
        </button>
      `;
      btn = document.getElementById("btn-detail-ping-expand");
      btn.addEventListener("click", () => {
        const nextExpanded = state.detailPingFocus >= 0 ? true : !state.detailPingExpanded;
        animateDetailPingExpand(nextExpanded);
      });
    } else {
      btn.setAttribute("aria-expanded", String(expanded));
      btn.setAttribute("title", titleTxt);
      const lbl = document.getElementById("detail-ping-expand-label");
      if (lbl) lbl.textContent = labelTxt;
    }
  };

  const runDetailChartAnimation = ({
    fromLegendH,
    toLegendH,
    fromPlotH,
    toPlotH,
    fromCardH,
    fromDialogH,
    fromDialogScrollH,
    fromExpand,
    toExpand,
    fromReveal = 1,
    toReveal = 1,
    ease = DETAIL_EXPAND_EASE,
    duration = 380,
    animateChevron = false,
    fadeLegend = false,
    fadeExpandBtn = false,
    whisperMode = null,
    targetStatusText = "",
    overrideHistory = null,
    overrideTab = null,
    anchorPlotBoxTop = null,
    anchorPlotBoxH = null,
    overridePingFocus = -1,
    onFinish,
  }) => {
    const card = document.getElementById("detail-chart-card");
    const plotArea = document.getElementById("detail-plot-area");
    if (!card || !plotArea || !legendSlotEl) return;

    const statusEl = whisperMode ? document.getElementById("detail-history-status") : null;
    const fadeStatus = whisperMode === "out" && isDetailWhisperVisible(statusEl);
    const startWhisperOpacity =
      detailChartTransition.active && statusEl && statusEl.style.opacity !== ""
        ? Math.max(0, Math.min(1, Number(statusEl.style.opacity)))
        : 1;

    if (detailChartTransition.rafId) {
      cancelAnimationFrame(detailChartTransition.rafId);
      detailChartTransition.rafId = 0;
    }

    const deltaCardH = (toLegendH - fromLegendH) + (toPlotH - fromPlotH);
    const toCardH = fromCardH + deltaCardH;
    const maxCardH = Math.ceil(Math.max(fromCardH, toCardH));
    const maxDialogH = Math.floor(window.innerHeight * 0.88);
    const toDialogH = Math.min(maxDialogH, Math.max(0, fromDialogScrollH + deltaCardH));
    // Mobile App mode uses a fixed 94dvh Bottom Sheet; mutating inline height would shrink it to 88vh and snap back up.
    const syncDialogHeight = !state.mobileAppMode && Math.abs(toDialogH - fromDialogH) >= 0.75;
    const syncLegendHeight = Math.abs(toLegendH - fromLegendH) >= 0.5;
    const expandSvg = animateChevron ? document.querySelector("#btn-detail-ping-expand svg") : null;
    const legendInner = fadeLegend ? legendSlotEl.firstElementChild : null;
    const expandWrap = fadeExpandBtn ? document.getElementById("detail-ping-expand-wrap") : null;
    let swappedToTargetStatus = false;

    if (expandSvg) {
      expandSvg.style.transition = "none";
      expandSvg.style.transform = `rotate(${(fromExpand * 180).toFixed(2)}deg)`;
    }
    if (syncLegendHeight) {
      legendSlotEl.style.height = `${fromLegendH.toFixed(2)}px`;
    }
    plotArea.style.height = `${fromPlotH.toFixed(2)}px`;
    if (syncDialogHeight) {
      dialog.style.height = `${fromDialogH.toFixed(2)}px`;
    }
    if (legendInner) {
      legendInner.style.opacity = fromReveal.toFixed(3);
    }
    if (expandWrap) {
      expandWrap.style.opacity = fromReveal.toFixed(3);
      expandWrap.style.transform = `translateY(${((1 - fromReveal) * 3).toFixed(2)}px)`;
    }
    if (statusEl) {
      if (whisperMode === "in") {
        setDetailWhisper(statusEl, detailChartLoadingLabel());
        statusEl.style.opacity = "";
        statusEl.style.transform = "";
      } else if (!fadeStatus) {
        statusEl.textContent = targetStatusText;
        statusEl.style.opacity = "";
        statusEl.style.transform = "";
      } else {
        const whisper = statusEl.querySelector(":scope > .sg-detail-loading-whisper");
        if (whisper) whisper.style.animationPlayState = "paused";
        statusEl.style.opacity = startWhisperOpacity.toFixed(3);
        statusEl.style.transform = "translateY(0px)";
      }
    }

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const effDuration = reducedMotion ? 1 : duration;
    const startAt = performance.now();

    detailChartTransition.active = true;
    detailChartTransition.pingExpandProgress = fromExpand;
    detailChartTransition.contentReveal = fromReveal;
    detailChartTransition.canvasMinHeight = maxCardH;
    detailChartTransition.anchorPlotBoxTop = anchorPlotBoxTop;
    detailChartTransition.anchorPlotBoxH = anchorPlotBoxH;
    detailChartTransition.overrideHistory = overrideHistory;
    detailChartTransition.overrideTab = overrideTab;
    detailChartTransition.overridePingFocus = overridePingFocus;

    if (!reducedMotion) drawDetailSlatsChartCanvas();

    const step = (now) => {
      const rawT = Math.min(1, (now - startAt) / effDuration);
      const eased = evalCubicBezier(ease[0], ease[1], ease[2], ease[3], rawT);
      const curLegendH = fromLegendH + (toLegendH - fromLegendH) * eased;
      const curPlotH = fromPlotH + (toPlotH - fromPlotH) * eased;
      const curExpand = fromExpand + (toExpand - fromExpand) * eased;
      const curReveal = fromReveal + (toReveal - fromReveal) * eased;

      detailChartTransition.pingExpandProgress = curExpand;
      detailChartTransition.contentReveal = curReveal;

      if (syncLegendHeight) {
        legendSlotEl.style.height = `${curLegendH.toFixed(2)}px`;
      }
      plotArea.style.height = `${curPlotH.toFixed(2)}px`;
      if (syncDialogHeight) {
        dialog.style.height = `${(fromDialogH + (toDialogH - fromDialogH) * eased).toFixed(2)}px`;
      }
      if (expandSvg) {
        expandSvg.style.transform = `rotate(${(curExpand * 180).toFixed(2)}deg)`;
      }
      if (legendInner) {
        legendInner.style.opacity = curReveal.toFixed(3);
      }
      if (expandWrap) {
        expandWrap.style.opacity = curReveal.toFixed(3);
        expandWrap.style.transform = `translateY(${((1 - curReveal) * 3).toFixed(2)}px)`;
      }
      if (statusEl && fadeStatus) {
        if (targetStatusText && rawT >= 0.45) {
          if (!swappedToTargetStatus) {
            swappedToTargetStatus = true;
            statusEl.textContent = targetStatusText;
          }
          const inT = evalCubicBezier(0.45, 0, 0.55, 1, (rawT - 0.45) / 0.55);
          statusEl.style.opacity = inT.toFixed(3);
          statusEl.style.transform = `translateY(${(3 * (1 - inT)).toFixed(2)}px)`;
        } else {
          const outT = evalCubicBezier(0.45, 0, 0.55, 1, Math.min(1, rawT / (targetStatusText ? 0.45 : 0.55)));
          statusEl.style.opacity = (startWhisperOpacity * (1 - outT)).toFixed(3);
          statusEl.style.transform = `translateY(${(-3 * outT).toFixed(2)}px)`;
        }
      }

      drawDetailSlatsChartCanvas();

      if (rawT < 1) {
        detailChartTransition.rafId = requestAnimationFrame(step);
        return;
      }

      detailChartTransition.rafId = 0;
      detailChartTransition.active = false;
      detailChartTransition.pingExpandProgress = toExpand;
      detailChartTransition.contentReveal = 1;
      detailChartTransition.canvasMinHeight = 0;
      detailChartTransition.anchorPlotBoxTop = null;
      detailChartTransition.anchorPlotBoxH = null;
      detailChartTransition.overrideHistory = null;
      detailChartTransition.overrideTab = null;

      legendSlotEl.style.height = "";
      plotArea.style.height = `${toPlotH}px`;
      dialog.style.height = "";
      if (expandSvg) {
        expandSvg.style.transition = "";
        expandSvg.style.transform = "";
      }
      if (legendInner) {
        legendInner.style.opacity = "";
      }
      if (expandWrap) {
        expandWrap.style.opacity = "";
        expandWrap.style.transform = "";
      }
      if (statusEl) {
        statusEl.style.opacity = "";
        statusEl.style.transform = "";
      }
      if (onFinish) {
        onFinish();
        return;
      }
      if (statusEl) renderDetailChartStatus();
      drawDetailSlatsChartCanvas();
    };

    if (reducedMotion) step(startAt + effDuration);
    else detailChartTransition.rafId = requestAnimationFrame(step);
  };

  const animateDetailPingExpand = (nextExpanded) => {
    const card = document.getElementById("detail-chart-card");
    const plotArea = document.getElementById("detail-plot-area");
    const livePingCount = getLivePingCount() ?? 0;
    if (!card || !plotArea || !legendSlotEl || livePingCount <= DETAIL_PING_COLLAPSED_COUNT) return;

    const wasIsolated = state.detailPingFocus >= 0;
    const fromExpand = wasIsolated
      ? 0
      : (detailChartTransition.active
        ? detailChartTransition.pingExpandProgress
        : (state.detailPingExpanded ? 1 : 0));
    const fromLegendH = legendSlotEl.offsetHeight || 24;
    const fromPlotH = plotArea.offsetHeight || DETAIL_PLOT_BASE_HEIGHT;
    const fromCardH = card.offsetHeight || 290;
    const fromDialogH = dialog.offsetHeight;
    const fromDialogScrollH = dialog.scrollHeight;

    if (wasIsolated) {
      state.detailPingFocus = -1;
      syncPingFocusChipAttrs();
    }
    state.detailPingExpanded = nextExpanded;
    detailChartHoverCol = -1;
    if (detailTip) {
      detailTip.classList.add("hidden");
      detailTip.classList.remove("inline-flex");
    }

    renderDetailPingExpandButton();
    const toPlotH = detailPlotHeight("ping", livePingCount, nextExpanded);

    // Top legend always shows all Ping nodes, so its height and plotBoxTop remain 100% frozen during expand/collapse
    runDetailChartAnimation({
      fromLegendH,
      toLegendH: fromLegendH,
      fromPlotH,
      toPlotH,
      fromCardH,
      fromDialogH,
      fromDialogScrollH,
      fromExpand,
      toExpand: nextExpanded ? 1 : 0,
      fromReveal: wasIsolated ? 0 : 1,
      toReveal: 1,
      ease: DETAIL_EXPAND_EASE,
      duration: 380,
      animateChevron: true,
      fadeLegend: false,
      anchorPlotBoxTop: null,
    });
  };

  renderDetailPingExpandButton();
  drawDetailSlatsChartCanvas();
  drawDetailNetSlatsCanvas();

  const chartCard = document.getElementById("detail-chart-card");
  const historyPlot = document.getElementById("detail-plot-area");
  const historyStatusEl = document.getElementById("detail-history-status");
  const historyExpandWrap = document.getElementById("detail-ping-expand-wrap");

  const measureHistoryFrame = () => ({
    fromLegendH: legendSlotEl.offsetHeight,
    fromPlotH: historyPlot.offsetHeight,
    fromCardH: chartCard.offsetHeight,
    fromDialogH: dialog.offsetHeight,
    fromDialogScrollH: dialog.scrollHeight,
  });

  const clearHistoryHover = () => {
    detailChartHoverCol = -1;
    detailTip?.classList.add("hidden");
    detailTip?.classList.remove("inline-flex");
  };

  const revealDetailHistory = (wasLoading) => {
    const frame = measureHistoryFrame();
    const prevPlotTop = historyPlot.offsetTop;
    if (!wasLoading || legendSlotEl.inert) cancelDetailChartTransition();
    clearHistoryHover();
    const nextLegendHtml = buildDetailLegendHtml();
    const toLegendH = measureLegendHeight(nextLegendHtml);
    legendSlotEl.innerHTML = nextLegendHtml;
    bindPingFocusButtons();
    renderDetailPingExpandButton();

    const ping = state.detailTab === "ping";
    const pingCount = getLivePingCount();
    const toPlotH = detailPlotHeight(state.detailTab, pingCount, state.detailPingExpanded);
    const expand = state.detailPingExpanded ? 1 : 0;
    if (!wasLoading) {
      renderDetailChartStatus();
      if (Math.abs(toLegendH - frame.fromLegendH) < 1 && Math.abs(toPlotH - frame.fromPlotH) < 1) {
        historyPlot.style.height = `${toPlotH}px`;
        drawDetailSlatsChartCanvas();
        return;
      }
    }
    runDetailChartAnimation({
      ...frame,
      toLegendH,
      toPlotH,
      fromExpand: expand,
      toExpand: expand,
      fromReveal: 0,
      fadeLegend: Boolean(nextLegendHtml) && (ping || !wasLoading),
      fadeExpandBtn: wasLoading && ping && (pingCount ?? 0) > DETAIL_PING_COLLAPSED_COUNT,
      whisperMode: wasLoading ? "out" : null,
      targetStatusText: historyStatus(state.detailTab),
      ease: wasLoading ? DETAIL_STATE_EASE : DETAIL_EXPAND_EASE,
      duration: wasLoading ? DETAIL_STATE_IN_DURATION : 380,
      anchorPlotBoxTop: prevPlotTop + (toLegendH - frame.fromLegendH),
      anchorPlotBoxH: toPlotH,
    });
  };

  const finishDetailFadeOut = (reservedLegendH) => {
    if (legendSlotEl.inert) {
      legendSlotEl.inert = false;
      historyExpandWrap.inert = false;
      legendSlotEl.replaceChildren();
      renderDetailPingExpandButton();
    }
    if (reservedLegendH) legendSlotEl.style.height = `${reservedLegendH}px`;
    syncChartHeader();
    if (detailHistory?.[state.detailTab] !== undefined) {
      onHistorySettled(state.detailTab);
    } else {
      if (state.detailTab === "load" && !legendSlotEl.firstElementChild) {
        legendSlotEl.innerHTML = buildDetailLegendHtml();
      }
      renderDetailChartStatus();
      drawDetailSlatsChartCanvas();
    }
  };

  const transitionToLoading = (prevHistory, prevTab, prevPingExpanded, prevPingFocus) => {
    syncChartHeader();
    if (!isDetailWhisperVisible(historyStatusEl)) {
      historyStatusEl.replaceChildren();
    }
    if (detailChartTransition.overrideTab !== null) {
      renderDetailChartStatus();
      return;
    }
    const frame = measureHistoryFrame();
    const prevPlotTop = historyPlot.offsetTop;
    cancelDetailChartTransition();
    clearHistoryHover();
    const wasChartLoaded = Boolean(prevHistory?.[prevTab]) && (prevTab === "load" || Boolean(prevHistory[prevTab].series.length));
    const isSamePingTab = state.detailTab === "ping" && prevTab === "ping";
    const keepExpanded = state.detailTab === "ping" && state.detailPingExpanded;
    const preservePingLegend = isSamePingTab && (wasChartLoaded || frame.fromLegendH > 24);
    const fadePing = wasChartLoaded && prevTab === "ping" && Boolean(legendSlotEl.firstElementChild);
    const nextLegendHtml = buildDetailLegendHtml();
    const toLegendH = preservePingLegend || keepExpanded ? frame.fromLegendH : measureLegendHeight(nextLegendHtml);
    const toPlotH = keepExpanded ? frame.fromPlotH : DETAIL_PLOT_BASE_HEIGHT;
    if (fadePing) {
      legendSlotEl.inert = true;
      historyExpandWrap.inert = true;
    } else {
      legendSlotEl.innerHTML = nextLegendHtml;
      bindPingFocusButtons();
      renderDetailPingExpandButton();
    }
    if (!wasChartLoaded) {
      renderDetailChartStatus();
      if (Math.abs(toLegendH - frame.fromLegendH) >= 1 || Math.abs(toPlotH - frame.fromPlotH) >= 1) {
        runDetailChartAnimation({
          ...frame,
          toLegendH,
          toPlotH,
          fromExpand: prevPingExpanded ? 1 : 0,
          toExpand: keepExpanded ? 1 : 0,
          fromReveal: 1,
          toReveal: 1,
          ease: DETAIL_STATE_EASE,
          duration: DETAIL_STATE_OUT_DURATION,
          onFinish: () => finishDetailFadeOut(preservePingLegend || keepExpanded ? toLegendH : 0),
        });
        return;
      }
      if (preservePingLegend || keepExpanded) legendSlotEl.style.height = `${toLegendH}px`;
      historyPlot.style.height = `${toPlotH}px`;
      drawDetailSlatsChartCanvas();
      return;
    }
    runDetailChartAnimation({
      ...frame,
      toLegendH,
      toPlotH,
      fromExpand: prevPingExpanded ? 1 : 0,
      toExpand: prevPingExpanded ? 1 : 0,
      fromReveal: 1,
      toReveal: 0,
      ease: DETAIL_STATE_EASE,
      duration: DETAIL_STATE_OUT_DURATION,
      fadeLegend: fadePing,
      fadeExpandBtn: fadePing && Boolean(historyExpandWrap.firstElementChild),
      whisperMode: "in",
      overrideHistory: prevHistory[prevTab],
      overrideTab: prevTab,
      anchorPlotBoxTop: prevPlotTop,
      anchorPlotBoxH: frame.fromPlotH,
      overridePingFocus: prevPingFocus,
      onFinish: () => finishDetailFadeOut(preservePingLegend || keepExpanded ? toLegendH : 0),
    });
  };

  const onHistorySettled = (settledTab) => {
    // The outgoing frame owns the plot until its completion handler runs.
    if (detailChartTransition.overrideTab !== null) {
      if (state.detailTab === settledTab && !isDetailWhisperVisible(historyStatusEl)) {
        historyStatusEl.replaceChildren();
      }
      return;
    }
    if (settledTab === "ping") {
      const livePingCount = getLivePingCount() ?? 0;
      if (state.detailPingFocus >= livePingCount) state.detailPingFocus = -1;
      if (state.detailTab !== settledTab) syncChartHeader();
    }
    if (state.detailTab === settledTab) {
      revealDetailHistory(true);
      syncChartHeader();
    }
  };

  renderDetailChartStatus();

  document.getElementById("btn-close-detail").addEventListener("click", dismissDetailModal);
  const copyButton = document.getElementById("btn-copy-detail");
  const copyLabel = copyButton.querySelector(".sg-copy-label");
  const copyFeedback = copyButton.querySelector(".sg-copy-feedback");
  const copyStatus = document.getElementById("detail-copy-status");
  const copyLabelDefault = copyLabel.textContent;
  let copyFeedbackTimer;
  let copyAttempt = 0;
  const resetCopyFeedback = () => {
    copyButton.removeAttribute("data-copied");
    copyButton.removeAttribute("data-failed");
    copyLabel.textContent = copyLabelDefault;
    copyStatus.textContent = "";
  };
  copyButton.addEventListener("click", async () => {
    const touch = tactileActivation(copyButton);
    const attempt = ++copyAttempt;
    const isCurrent = () => attempt === copyAttempt && copyButton.isConnected
      && modal.open && state.selectedNodeId === node.uuid;
    clearTimeout(copyFeedbackTimer);
    resetCopyFeedback();
    let ok;
    try {
      ok = await copyDetailUrl(node.uuid, dialog, isCurrent);
    } catch {
      ok = false;
    }
    if (!isCurrent()) return;
    const message = ok ? bilingual("已复制", "Copied") : bilingual("复制失败", "Copy failed");
    const compactMessage = ok ? bilingual("已复制", "Copied") : bilingual("失败", "Failed");
    void copyButton.offsetWidth;
    copyLabel.textContent = message;
    if (copyFeedback) copyFeedback.textContent = compactMessage;
    copyButton.setAttribute(ok ? "data-copied" : "data-failed", "");
    if (touch && modal.dataset.open === "true") {
      if (ok) vibrateTap(10);
      else showTactileError(copyButton, touch);
    }
    requestAnimationFrame(() => {
      if (!isCurrent()) return;
      const announced = message === lastCopyAnnouncedMessage ? `${message}\u00A0` : message;
      lastCopyAnnouncedMessage = announced;
      copyStatus.textContent = announced;
    });
    copyFeedbackTimer = setTimeout(() => {
      if (isCurrent()) resetCopyFeedback();
    }, ACTION_FEEDBACK_MS);
  });
  const detailPinBtn = document.getElementById("btn-detail-pin");
  if (detailPinBtn) {
    detailPinBtn.addEventListener("click", () => {
      togglePinnedNode(node.uuid);
      const nowPinned = isNodeFeatured(node);
      detailPinBtn.setAttribute("data-pinned", String(nowPinned));
      const lblEl = document.getElementById("detail-pin-label");
      if (lblEl) lblEl.textContent = nowPinned ? (isZh ? "取消置顶" : "Unpin") : t("pinned");
      detailPinBtn.setAttribute("title", nowPinned ? (isZh ? "取消置顶" : "Unpin server") : (isZh ? "置顶服务器" : "Pin server"));
    });
  }
  const chartHeader = document.getElementById("detail-chart-header-left");
  const syncChartHeader = () => {
    const hasTabs = Boolean(chartHeader.querySelector("[data-dtab]"));
    if (hasTabs === detailHistory.hasPing) return;
    const hadFocus = chartHeader.contains(document.activeElement);
    chartHeader.innerHTML = buildChartHeaderLeft();
    if (hadFocus) dialog.querySelector('[data-dhours][aria-pressed="true"]')?.focus();
  };
  activeDetailModalHandlers = {
    uuid: node.uuid,
    onHistorySettled,
    syncChartHeader,
    transitionToLoading,
  };
  chartHeader.addEventListener("click", (event) => {
    const nextTab = event.target.closest("[data-dtab]")?.dataset.dtab;
    if (!nextTab || state.detailTab === nextTab) return;
    const prevTab = state.detailTab;
    const wasLoading = detailHistory[prevTab] === undefined;
    const prevPingExpanded = state.detailPingExpanded;
    state.detailTab = nextTab;
    if (nextTab === "load") state.detailPingExpanded = false;
    for (const button of chartHeader.querySelectorAll("[data-dtab]")) {
      const active = String(button.dataset.dtab === nextTab);
      button.setAttribute("data-active", active);
      button.setAttribute("aria-pressed", active);
    }
    if (detailHistory[nextTab] === undefined) {
      transitionToLoading(detailHistory, prevTab, prevPingExpanded, state.detailPingFocus);
    } else {
      revealDetailHistory(wasLoading);
    }
  });
  dialog.querySelectorAll("[data-dhours]").forEach((b) => {
    b.addEventListener("click", () => {
      const nextHours = Number(b.getAttribute("data-dhours"));
      if (state.detailHours === nextHours) return;
      const prevHistory = detailHistory;
      const prevTab = state.detailTab;
      const prevPingExpanded = state.detailPingExpanded;
      const prevPingFocus = state.detailPingFocus;
      state.detailHours = nextHours;
      state.detailPingFocus = -1;
      dialog.querySelectorAll("[data-dhours]").forEach((btn) => {
        const active = String(Number(btn.dataset.dhours) === state.detailHours);
        btn.setAttribute("data-active", active);
        btn.setAttribute("aria-pressed", active);
      });
      ensureDetailHistory(node);
      transitionToLoading(prevHistory, prevTab, prevPingExpanded, prevPingFocus);
    });
  });
  bindPingFocusButtons();
}

function renderAll({ syncCharts = false } = {}) {
  renderHeader();
  renderOverviewLayout();
  renderSummary({ draw: false });
  renderEventFeed();
  renderGroups();
  renderNodes();
  const drawOverview = () => {
    renderMapMarkers();
    drawNetSlatsChartCanvas();
  };
  if (syncCharts) drawOverview();
  else requestAnimationFrame(drawOverview);
  if (state.selectedNodeId) renderDetailModal();
}

// ---- Event Listeners ----
bindTactileControls();

let themeTransitionSeq = 0;

function applyAppearanceChange(nextAppearance, { persist = true } = {}) {
  const nextTheme = resolveAppearance(nextAppearance);
  const themeChanged = nextTheme !== state.theme;
  state.appearance = nextAppearance;
  if (persist) storePreferences({ appearance: nextAppearance });

  const syncRender = () => renderAll({ syncCharts: true });

  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!themeChanged || reducedMotion || typeof document.startViewTransition !== "function") {
    syncRender();
    return;
  }

  const seq = ++themeTransitionSeq;
  const root = document.documentElement;
  const clearSwitching = () => {
    if (seq === themeTransitionSeq) {
      root.removeAttribute("data-theme-switching");
    }
  };
  const transition = document.startViewTransition(() => {
    root.setAttribute("data-theme-switching", "true");
    syncRender();
    void root.offsetWidth;
  });
  transition.ready.then(clearSwitching, clearSwitching);
  transition.finished.then(clearSwitching, clearSwitching);
  return transition.updateCallbackDone;
}

document.querySelectorAll("#theme-tabs [data-appearance]").forEach((tab) => {
  tab.addEventListener("click", () => {
    applyAppearanceChange(tab.getAttribute("data-appearance"));
  });
});

document.getElementById("btn-theme-toggle")?.addEventListener("click", () => {
  applyAppearanceChange(state.theme === "dark" ? "light" : "dark");
});

if (mediaDark && mediaDark.addEventListener) {
  mediaDark.addEventListener("change", () => {
    if (state.appearance === "system") applyAppearanceChange("system", { persist: false });
  });
}

document.getElementById("btn-view-card").addEventListener("click", () => setDisplayPreferences({ view: "card" }));
document.getElementById("btn-view-table").addEventListener("click", () => setDisplayPreferences({ view: "table" }));
document.getElementById("btn-reset-display").addEventListener("click", () => {
  const prevWordmark = Boolean(state.settings.show_hero_wordmark);
  displayOverrides = {};
  setMapOverlapMode("cluster");
  overviewCarousel.userInteracted = false;
  overviewCarousel.selectedSlideId = null;
  overviewCarousel.settledIndex = -1;
  overviewCarousel.lastLayoutSig = "";
  applyDisplayPreferences();
  storePreferences({ displayOverrides, mapOverlapMode: state.mapOverlapMode });
  renderAll();
  if (!prevWordmark && state.settings.show_hero_wordmark) {
    requestAnimationFrame(() => initHeroWordmarkShuffle());
  }
});
document.getElementById("btn-lang").addEventListener("click", () => {
  state.lang = state.lang === "zh-CN" ? "en" : "zh-CN";
  storePreferences({ lang: state.lang });
  renderAll();
});
document.getElementById("btn-online-only").addEventListener("click", () => { state.onlyOnline = !state.onlyOnline; renderAll(); });
document.getElementById("search-input").addEventListener("input", (e) => {
  state.search = e.target.value;
  renderNodes();
  renderMapMarkers();
});

// Mutually exclusive probe status, view options, and sort popovers
document.getElementById("probe-status-trigger").addEventListener("click", (e) => {
  e.stopPropagation();
  state.probeMenuOpen = !state.probeMenuOpen;
  if (state.probeMenuOpen) {
    if (state.sortMenuOpen) { state.sortMenuOpen = false; renderSortSelect(); }
    if (state.viewOptionsOpen) { state.viewOptionsOpen = false; renderViewOptionsMenu(); }
  }
  renderProbeStatus({ syncCustomInput: state.probeMenuOpen });
  focusInlinePopoverOnKeyboard(e, state.probeMenuOpen, document.getElementById("probe-refresh-now"));
});
document.getElementById("btn-view-options").addEventListener("click", (e) => {
  e.stopPropagation();
  state.viewOptionsOpen = !state.viewOptionsOpen;
  if (state.viewOptionsOpen) {
    if (state.sortMenuOpen) { state.sortMenuOpen = false; renderSortSelect(); }
    if (state.probeMenuOpen) { state.probeMenuOpen = false; renderProbeStatus(); }
  }
  renderViewOptionsMenu();
  focusInlinePopoverOnKeyboard(e, state.viewOptionsOpen, document.querySelector("#view-options-menu [data-vo-sw]:enabled"));
});
document.getElementById("sort-select-trigger").addEventListener("click", (e) => {
  e.stopPropagation();
  state.sortMenuOpen = !state.sortMenuOpen;
  if (state.sortMenuOpen) {
    if (state.viewOptionsOpen) { state.viewOptionsOpen = false; renderViewOptionsMenu(); }
    if (state.probeMenuOpen) { state.probeMenuOpen = false; renderProbeStatus(); }
  }
  renderSortSelect();
  focusInlinePopoverOnKeyboard(e, state.sortMenuOpen, sortEntryOption(document.getElementById("sort-select-menu")));
});

function sortEntryOption(menu) {
  return menu.querySelector('[aria-selected="true"]') ?? menu.querySelector("[data-sort-val]");
}

document.getElementById("sort-select-menu").addEventListener("keydown", (e) => {
  const option = e.target.closest("[data-sort-val]");
  if (!option) return;
  const menu = e.currentTarget;
  let next;
  switch (e.key) {
    case "ArrowDown": next = option.nextElementSibling; break;
    case "ArrowUp": next = option.previousElementSibling; break;
    case "Home": next = menu.firstElementChild; break;
    case "End": next = menu.lastElementChild; break;
    default: return;
  }
  e.preventDefault();
  next?.focus();
});

// Native <dialog> Right Drawer handlers (Escape via cancel, light-dismiss outside sheet)
const managedDrawerEl = document.getElementById("managed-drawer");
const managedDrawerPanelEl = document.getElementById("managed-drawer-panel");
document.getElementById("btn-managed").addEventListener("click", (e) => {
  e.stopPropagation();
  setDrawerOpen(!state.drawerOpen, e.currentTarget);
});
document.getElementById("btn-drawer-close").addEventListener("click", () => setDrawerOpen(false));
managedDrawerEl.addEventListener("cancel", (e) => {
  if (e.cancelable) {
    e.preventDefault();
    setDrawerOpen(false);
  }
});
managedDrawerEl.addEventListener("close", () => {
  state.drawerOpen = false;
  managedDrawerEl.setAttribute("data-open", "false");
  document.getElementById("btn-managed").setAttribute("aria-expanded", "false");
  document.getElementById("dock-btn-managed")?.setAttribute("data-active", "false");
  syncMobileOverlayState();
});
let drawerPressedOutside = false;
managedDrawerEl.addEventListener("pointerdown", (e) => {
  drawerPressedOutside = !managedDrawerPanelEl.contains(e.target);
});
managedDrawerEl.addEventListener("pointerup", (e) => {
  if (drawerPressedOutside && !managedDrawerPanelEl.contains(e.target)) {
    setDrawerOpen(false);
  }
  drawerPressedOutside = false;
});

// Native <dialog> Detail Modal handlers (animated Alert-Dialog Esc + backdrop light-dismiss)
const detailModalEl = document.getElementById("detail-modal");
const detailCardEl = document.getElementById("detail-dialog");
detailModalEl.addEventListener("cancel", (e) => {
  if (e.cancelable) {
    e.preventDefault();
    dismissDetailModal();
  }
});
detailModalEl.addEventListener("close", () => {
  if (detailModalEl.open) return;
  dismissDetailModal();
  detailModalEl.setAttribute("data-open", "false");
  detailModalEl.returnValue = "";
});
let detailPressedOutside = false;
const isOutsideEl = (e, el) => {
  const r = el.getBoundingClientRect();
  return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
};
detailModalEl.addEventListener("pointerdown", (e) => {
  detailPressedOutside = isOutsideEl(e, detailCardEl);
});
detailModalEl.addEventListener("pointerup", (e) => {
  if (detailPressedOutside && isOutsideEl(e, detailCardEl)) {
    dismissDetailModal();
  }
  detailPressedOutside = false;
});

// Login dialog handlers
const authModalEl = document.getElementById("auth-modal");
const authDialogEl = document.getElementById("auth-dialog");
const authSubmit = document.getElementById("btn-auth-submit");
const authError = document.getElementById("auth-error");
const authStatus = document.getElementById("auth-status");
const authFields = document.getElementById("auth-fields");
const authUser = document.getElementById("auth-user");
const authPass = document.getElementById("auth-pass");
const authOtp = document.getElementById("auth-otp");
const authOtpField = document.getElementById("auth-otp-field");
const authInputs = [authUser, authPass, authOtp];
const secureLogin = window.isSecureContext;
if (!secureLogin) {
  authSubmit.disabled = true;
  for (const input of authDialogEl.querySelectorAll("input")) input.disabled = true;
}
let authCloseTimer = 0;
let authView = null;

function describeAuthError(input, errorId) {
  input.setAttribute("aria-invalid", String(Boolean(errorId)));
  if (errorId) input.setAttribute("aria-describedby", errorId);
  else input.removeAttribute("aria-describedby");
}

function setAuthFieldError(input, message = "") {
  const error = document.getElementById(`${input.id}-error`);
  error.textContent = message;
  describeAuthError(input, message && error.id);
}

function clearAuthFormError(editedInput) {
  if (!authError.textContent) return;
  const sharesError = input => input.getAttribute("aria-describedby") === authError.id;
  // Editing clears a field/group error only if that input helped cause it.
  // Form-level errors have no field associations and still clear on any edit.
  if (editedInput && !sharesError(editedInput) && authInputs.some(sharesError)) return;
  authError.textContent = "";
  for (const input of authInputs) {
    if (sharesError(input)) describeAuthError(input);
  }
}

function resetAuthForm() {
  authDialogEl.reset();
  authOtp.disabled = true;
  authOtpField.hidden = true;
  clearAuthFormError();
  for (const input of authInputs) setAuthFieldError(input);
}

function missingAuthFieldMessage(input) {
  if (input.disabled || !input.validity.valueMissing) return "";
  if (input === authUser) return bilingual("请输入用户名。", "Enter your username.");
  if (input === authPass) return bilingual("请输入密码。", "Enter your password.");
  return bilingual("请输入两步验证码。", "Enter your two-factor code.");
}

function openAuthModal(invoker) {
  if (!authView || authView.closing || !authModalEl.open) {
    // A new presentation can start before the previous close event.
    if (authView) resetAuthForm();
    authView = { revision: 0, attempted: false, closing: false };
  }
  const view = authView;
  if (!secureLogin) {
    authError.textContent = bilingual("请使用 HTTPS 打开站点后再登录。", "Open this site over HTTPS to sign in.");
  }
  clearTimeout(authCloseTimer);
  authCloseTimer = 0;
  if (!authModalEl.open) {
    authUser.toggleAttribute("autofocus", !state.mobileAppMode);
    document.getElementById("btn-auth-close").toggleAttribute("autofocus", state.mobileAppMode);
    authModalEl.setAttribute("data-open", "false");
    openNativeSheetDialog(authModalEl, invoker);
    syncMobileOverlayState();
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (authView === view && !view.closing && authModalEl.open) authModalEl.setAttribute("data-open", "true");
      });
    });
  } else {
    authModalEl.setAttribute("data-open", "true");
    syncMobileOverlayState();
  }
}

function closeAuthModal() {
  const view = authView;
  if (!view || view.closing || !authModalEl.open) {
    syncMobileOverlayState();
    return;
  }
  view.closing = true;
  authModalEl.setAttribute("data-open", "false");
  syncMobileOverlayState();
  clearTimeout(authCloseTimer);
  const finishClose = () => {
    if (authView !== view || !authModalEl.open) return;
    clearTimeout(authCloseTimer);
    authModalEl.close();
    syncMobileOverlayState();
  };
  const transitions = state.mobileAppMode ? authModalEl.getAnimations({ subtree: true }).filter(({ effect }) =>
    effect?.target === authDialogEl || effect?.target === authModalEl
  ) : [];
  authCloseTimer = setTimeout(finishClose, transitions.length ? 480 : state.mobileAppMode ? 420 : 170);
  if (transitions.length) Promise.allSettled(transitions.map((tr) => tr.finished)).then(finishClose);
}

document.getElementById("btn-auth").addEventListener("click", (e) => openAuthModal(e.currentTarget));
document.getElementById("btn-auth-close").addEventListener("click", () => closeAuthModal());
document.getElementById("btn-auth-cancel").addEventListener("click", () => closeAuthModal());
authFields.addEventListener("input", (event) => {
  if (!authView || authView.closing) return;
  authView.revision++;
  clearAuthFormError(event.target);
  if (authView.attempted) setAuthFieldError(event.target, missingAuthFieldMessage(event.target));
});
authDialogEl.addEventListener("invalid", (event) => {
  if (!authView || authView.closing || authSubmit.disabled || !event.target.validity.valueMissing) return;
  authView.attempted = true;
  // Let native validation focus the first missing field; present every field's
  // own error, but clear the old server result and give tactile feedback once.
  if (event.target === authDialogEl.querySelector("input:invalid")) {
    clearAuthFormError();
    showTactileError(authFields, tactileActivation(authSubmit));
  }
  setAuthFieldError(event.target, missingAuthFieldMessage(event.target));
}, true);
authDialogEl.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!secureLogin || authSubmit.disabled || !authView || authView.closing) return;
  const view = authView;
  const revision = view.revision;
  view.attempted = true;
  const touch = tactileActivation(event.submitter);
  const credentials = Object.fromEntries(new FormData(authDialogEl));
  clearAuthFormError();
  for (const input of authInputs) setAuthFieldError(input);
  authSubmit.disabled = true;
  authStatus.textContent = bilingual("正在登录…", "Signing in…");
  try {
    const { status } = await login(credentials);
    if (status === 'success') {
      if (authView === view && !view.closing && authModalEl.open) {
        if (touch && authModalEl.dataset.open === "true") vibrateTap();
        authDialogEl.reset();
      }
      const loggedIn = await refreshDashboard().catch(() => false);
      if (authView === view || loggedIn) closeAuthModal();
      return;
    }
    // Input events also invalidate edit-and-revert; comparing values covers
    // autofill changes that did not emit input. Neither check gates the session cookie.
    if (authView !== view || view.closing || !authModalEl.open || view.revision !== revision
      || authInputs.some(input => !input.disabled && input.value !== credentials[input.name])) return;

    switch (status) {
      case "2fa_required":
      case "2fa_invalid":
        authOtpField.hidden = false;
        authOtp.disabled = false;
        if (status === "2fa_invalid") {
          authError.textContent = bilingual("验证码无效。", "Invalid two-factor code.");
          describeAuthError(authOtp, authError.id);
          showTactileError(authFields, touch);
        }
        authOtp.focus();
        break;
      case "invalid_credentials":
        authError.textContent = bilingual("用户名或密码不正确。", "The username or password is incorrect.");
        describeAuthError(authUser, authError.id);
        describeAuthError(authPass, authError.id);
        showTactileError(authFields, touch);
        break;
      case "network_error":
        authError.textContent = bilingual("无法连接服务器，请检查网络后重试。", "Could not reach the server. Check your connection and try again.");
        break;
      case "timeout":
        authError.textContent = bilingual("登录请求超时，请重试。", "The sign-in request timed out. Try again.");
        break;
      case "rate_limited":
        authError.textContent = bilingual("登录请求过多，请稍后重试。", "Too many sign-in requests. Try again later.");
        break;
      case "password_disabled":
        authError.textContent = bilingual("此站点已禁用密码登录。", "This site has disabled password sign-in.");
        break;
      default:
        authError.textContent = bilingual("服务器暂时无法处理登录，请稍后重试。", "The server could not complete sign-in. Try again later.");
    }
  } finally {
    authStatus.textContent = "";
    authSubmit.disabled = false;
  }
});
authModalEl.addEventListener("cancel", (e) => {
  if (e.cancelable) {
    e.preventDefault();
    closeAuthModal();
  }
});
authModalEl.addEventListener("close", () => {
  if (authModalEl.open) return;
  authView = null;
  authModalEl.setAttribute("data-open", "false");
  authModalEl.returnValue = "";
  resetAuthForm();
  syncMobileOverlayState();
  if (state.loggedIn && !state.mobileAppMode && !authModalEl.hasAttribute("aria-modal")
    && !hasNativeSheet() && !openIOSSheet()) document.getElementById("btn-admin").focus();
});
let authPressedOutside = false;
authModalEl.addEventListener("pointerdown", (e) => {
  authPressedOutside = isOutsideEl(e, authDialogEl);
});
authModalEl.addEventListener("pointerup", (e) => {
  if (authPressedOutside && isOutsideEl(e, authDialogEl)) {
    closeAuthModal();
  }
  authPressedOutside = false;
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Tab" && !e.defaultPrevented && state.mobileAppMode) handleMobilePopoverTab(e);
  // Native dialogs own the top layer and handle Escape through their cancel event.
  if (e.key === "Escape" && !e.defaultPrevented && !hasNativeSheet()) {
    const sheet = openIOSSheet();
    if (sheet) {
      e.preventDefault();
      if (sheet === authModalEl) closeAuthModal();
      else if (sheet === detailModalEl) dismissDetailModal();
      else setDrawerOpen(false);
      return;
    }
    if (!hasOpenInlinePopover() && closeMapTooltip()) {
      e.preventDefault();
      renderMapMarkers();
      return;
    }
    if (state.probeMenuOpen) {
      state.probeMenuOpen = false;
      renderProbeStatus();
    }
    if (state.sortMenuOpen) {
      state.sortMenuOpen = false;
      const menu = document.getElementById("sort-select-menu");
      renderSortSelect({ restoreFocus: menu.contains(document.activeElement) });
    }
    if (state.viewOptionsOpen) {
      state.viewOptionsOpen = false;
      const menu = document.getElementById("view-options-menu");
      renderViewOptionsMenu({ restoreFocus: menu.contains(document.activeElement) });
    }
  }
});

document.addEventListener("click", (e) => {
  const probeRoot = document.getElementById("probe-status-root");
  const probeMenu = document.getElementById("probe-status-menu");
  if (state.probeMenuOpen && probeRoot && !probeRoot.contains(e.target) && (!probeMenu || !probeMenu.contains(e.target))) {
    state.probeMenuOpen = false;
    renderProbeStatus();
  }
  const sortRoot = document.getElementById("sort-select-root");
  const sortMenu = document.getElementById("sort-select-menu");
  if (state.sortMenuOpen && sortRoot && !sortRoot.contains(e.target) && (!sortMenu || !sortMenu.contains(e.target))) {
    state.sortMenuOpen = false;
    renderSortSelect();
  }
  const viewRoot = document.getElementById("view-tabs-root");
  const viewMenu = document.getElementById("view-options-menu");
  if (state.viewOptionsOpen && viewRoot && !viewRoot.contains(e.target) && (!viewMenu || !viewMenu.contains(e.target))) {
    state.viewOptionsOpen = false;
    renderViewOptionsMenu();
  }
});

// ---- Progressive Single-Row Navbar Fitter (ResizeObserver, zero wrapping on desktop & mobile) ----
let navbarFitRaf = 0;

function measureAndFitNavbar() {
  const header = document.querySelector(".km-navbar");
  const controls = header?.querySelector(".km-navbar-controls");
  if (!header || !controls || header.clientWidth <= 0) return;

  const probeRoot = document.getElementById("probe-status-root");
  const levels = state.mobileAppMode ? [2, 3] : [0, 1, 2, 3];
  const prevLevel = header.getAttribute("data-nav-compact") || "0";
  const headerRect = header.getBoundingClientRect();
  const headerStyle = getComputedStyle(header);
  const padRight = parseFloat(headerStyle.paddingRight) || 0;
  const innerRight = headerRect.right - padRight;

  let chosen = levels[levels.length - 1];
  for (const level of levels) {
    header.setAttribute("data-nav-compact", String(level));
    const cr = controls.getBoundingClientRect();
    const headerFits =
      header.scrollWidth <= header.clientWidth + 1 &&
      controls.scrollWidth <= controls.clientWidth + 1 &&
      cr.right <= innerRight + 0.5;
    let probeClear = true;
    if (probeRoot && !probeRoot.classList.contains("hidden") && probeRoot.offsetWidth > 0) {
      const pr = probeRoot.getBoundingClientRect();
      probeClear = pr.right + 6 <= cr.left;
    }
    if (headerFits && probeClear) {
      chosen = level;
      break;
    }
  }
  header.setAttribute("data-nav-compact", String(chosen));
  if (String(chosen) !== prevLevel && state.probeMenuOpen && !state.mobileAppMode) {
    clampMenuInViewport(probeRoot, document.getElementById("probe-status-menu"), "bottom-start");
  }
}

function scheduleNavbarFit() {
  if (navbarFitRaf) return;
  navbarFitRaf = requestAnimationFrame(() => {
    navbarFitRaf = 0;
    measureAndFitNavbar();
  });
}

function initNavbarAdaptiveFit() {
  const header = document.querySelector(".km-navbar");
  if (!header || typeof ResizeObserver !== "function") {
    scheduleNavbarFit();
    return;
  }
  const ro = new ResizeObserver(() => scheduleNavbarFit());
  ro.observe(header);
  const controls = header.querySelector(".km-navbar-controls");
  if (controls) ro.observe(controls);
  const probeRoot = document.getElementById("probe-status-root");
  if (probeRoot) ro.observe(probeRoot);
  scheduleNavbarFit();
}

// ---- Strict Mobile Touch App Shell (Bottom Dock, View Tabs, Portaled Bottom Sheets & Swipe Dismiss) ----
const MOBILE_APP_MQ = "(pointer: coarse) and (max-width: 767px)";
const mobileAppMedia = window.matchMedia ? window.matchMedia(MOBILE_APP_MQ) : null;
const MOBILE_PORTAL_MENUS = [
  { menuId: "probe-status-menu", homeId: "probe-status-root", triggerId: "probe-status-trigger" },
  { menuId: "view-options-menu", homeId: "view-tabs-root", triggerId: "btn-view-options" },
  { menuId: "sort-select-menu", homeId: "sort-select-root", triggerId: "sort-select-trigger" },
];
let dockHiddenByScroll = false;
let dockHideSettleTimer = 0;
let bottomPullRevealed = false;
let inlinePopoverWasOpen = false;
let inlinePopoverOpenScrollY = 0;

const isIOSSafariBrowser = (() => {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isIOS = /iP(hone|od|ad)/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/.test(ua);
  return isIOS && isSafari;
})();

let iosViewportProbes = null;
function ensureIOSViewportProbes() {
  if (!isIOSSafariBrowser) return null;
  if (iosViewportProbes) return iosViewportProbes;
  const makeProbe = (unit) => {
    const el = document.createElement("div");
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = `position:fixed;top:0;left:0;width:0;height:100${unit};pointer-events:none;visibility:hidden;contain:strict;`;
    document.body.appendChild(el);
    return el;
  };
  iosViewportProbes = {
    svh: makeProbe("svh"),
    lvh: makeProbe("lvh"),
    dvh: makeProbe("dvh"),
  };
  return iosViewportProbes;
}

function readIOSSafariBarState() {
  const probes = ensureIOSViewportProbes();
  if (!probes) return { collapsible: false, collapsed: false };
  const svh = probes.svh.getBoundingClientRect().height;
  const lvh = probes.lvh.getBoundingClientRect().height;
  const dvh = probes.dvh.getBoundingClientRect().height;
  const span = lvh - svh;
  if (span < 12) return { collapsible: false, collapsed: false };
  const currentH = Math.max(window.innerHeight || 0, dvh);
  const threshold = Math.min(8, span * 0.2);
  return { collapsible: true, collapsed: currentH > svh + threshold };
}

function computeIOSSheetBleed() {
  const probes = ensureIOSViewportProbes();
  const svh = probes ? probes.svh.getBoundingClientRect().height : (window.innerHeight || 0);
  const lvh = probes ? probes.lvh.getBoundingClientRect().height : (window.innerHeight || 0);
  const ih = window.innerHeight || svh;
  const barDelta = Math.max(0, lvh - ih);
  const extra = Math.max(0, (window.screen?.height || 0) - ih - 44);
  return Math.round(Math.min(130, Math.max(barDelta + 44, Math.min(extra, 112))));
}

function syncIOSSheetGeometry(dialogEl) {
  if (!dialogEl || !state.mobileAppMode || !isIOSSafariBrowser) return;
  const ih = Math.round(window.innerHeight || 0);
  const vv = window.visualViewport;
  const vvH = vv ? Math.round(vv.height) : ih;
  const keyboardOpen = Boolean(vv && ih - vvH > 100);
  const top = keyboardOpen
    ? Math.max(0, Math.round(vv.pageTop || 0))
    : Math.max(0, Math.round(window.scrollY || 0));
  const vh = keyboardOpen ? vvH : ih;
  const bleed = keyboardOpen ? 0 : computeIOSSheetBleed();
  dialogEl.style.setProperty("--sg-ios-sheet-top", `${top}px`);
  dialogEl.style.setProperty("--sg-ios-sheet-vh", `${vh}px`);
  dialogEl.style.setProperty("--sg-ios-sheet-bleed", `${bleed}px`);
}

const sheetDialogs = [managedDrawerEl, detailModalEl, authModalEl];
const iosSheetInvokers = new WeakMap();
const iosSheetFocus = new WeakMap();
let pendingSheetFocus = null;

function openIOSSheet() {
  // These absolute-positioned siblings stack in DOM order, with login above detail.
  return sheetDialogs.findLast(dialog => dialog.open && dialog.hasAttribute("aria-modal"));
}

function hasNativeSheet() {
  return sheetDialogs.some(dialog => dialog.matches(":modal"));
}

function syncStageBackgroundInert() {
  const stage = document.getElementById("sg-stage");
  const sheet = openIOSSheet();
  const native = hasNativeSheet();
  const loading = stage.dataset.loaderActive === "true";
  for (const region of stage.querySelectorAll(":scope > :is(header, main, footer, nav, #mobile-sheet-host)")) {
    region.inert = loading || Boolean(sheet);
  }
  for (const dialog of sheetDialogs) {
    dialog.inert = dialog.open && dialog.hasAttribute("aria-modal") && (native || dialog !== sheet);
  }
  if (native) return;
  if (sheet) {
    if (!sheet.contains(document.activeElement)) {
      iosSheetFocus.get(sheet)?.focus({ preventScroll: true });
      if (!sheet.contains(document.activeElement)) {
        sheet.querySelector("[autofocus]").focus({ preventScroll: true });
      }
    }
  } else if (!loading && pendingSheetFocus) {
    const target = pendingSheetFocus;
    pendingSheetFocus = null;
    target.focus({ preventScroll: true });
  }
}

function openNativeSheetDialog(dialogEl, invoker = document.activeElement) {
  closeAllInlineSheets();
  const currentSheet = openIOSSheet();
  if (currentSheet?.contains(document.activeElement)) {
    iosSheetFocus.set(currentSheet, document.activeElement);
  }
  if (state.mobileAppMode && isIOSSafariBrowser) {
    syncIOSSheetGeometry(dialogEl);
    iosSheetInvokers.set(dialogEl, invoker);
    dialogEl.setAttribute("aria-modal", "true");
    dialogEl.show();
    syncStageBackgroundInert();
    return;
  }
  dialogEl.showModal();
  syncStageBackgroundInert();
}

function hasOpenInlinePopover() {
  return Boolean(state.probeMenuOpen || state.viewOptionsOpen || state.sortMenuOpen);
}

function closeAllInlineSheets() {
  let changed = false;
  if (state.probeMenuOpen) { state.probeMenuOpen = false; renderProbeStatus(); changed = true; }
  if (state.viewOptionsOpen) { state.viewOptionsOpen = false; renderViewOptionsMenu(); changed = true; }
  if (state.sortMenuOpen) { state.sortMenuOpen = false; renderSortSelect(); changed = true; }
  return changed;
}

function handleMobilePopoverTab(e) {
  if (!hasOpenInlinePopover()) return;
  const active = document.activeElement;
  for (const { menuId, triggerId } of MOBILE_PORTAL_MENUS) {
    const menu = document.getElementById(menuId);
    if (menu.dataset.open !== "true") continue;
    const trigger = document.getElementById(triggerId);
    if (active !== trigger && !menu.contains(active)) return;
    const entry = menuId === "sort-select-menu" ? sortEntryOption(menu) : menu.querySelector("button:enabled");
    if (active === trigger && !e.shiftKey && entry) {
      e.preventDefault();
      entry.focus({ preventScroll: true });
      return;
    }
    if (active !== trigger && menuId !== "sort-select-menu") {
      const items = [...menu.querySelectorAll("button:enabled, input:enabled:not([tabindex='-1'])")];
      if (active !== (e.shiftKey ? items[0] : items.at(-1))) return;
    }
    // Resume sequential focus from the trigger's DOM location, not the portal.
    closeAllInlineSheets();
    trigger.focus({ preventScroll: true });
    return;
  }
}

function syncMobileDockVisibility({ fast = false, instant = false } = {}) {
  const dock = document.getElementById("mobile-dock");
  if (!dock) return;
  const nextHidden = String(dockHiddenByScroll);
  const nextEdge = String(Boolean(fast && !dockHiddenByScroll));
  const hiddenChanged = dock.getAttribute("data-dock-hidden") !== nextHidden;
  clearTimeout(dockHideSettleTimer);

  if (instant && dockHiddenByScroll) {
    dock.setAttribute("data-dock-revealed", "true");
    dock.setAttribute("data-dock-edge", "false");
    dock.setAttribute("data-dock-hidden", "true");
    dock.setAttribute("data-dock-settled-hidden", "true");
    return;
  }

  const surface = dock.querySelector(".sg-mobile-dock-surface") || dock;
  if (!dockHiddenByScroll && dock.hasAttribute("data-dock-settled-hidden")) {
    // Restore visibility & backdrop-filter and commit the hidden start frame before fading in.
    dock.removeAttribute("data-dock-settled-hidden");
    void surface.offsetWidth;
  }
  if (hiddenChanged && dock.getAttribute("data-dock-revealed") !== "true") {
    // Detach any still-running initial reveal animation and commit base styles before toggling
    // data-dock-hidden, otherwise WebKit skips the CSS transition and snaps directly to the end state.
    dock.setAttribute("data-dock-revealed", "true");
    void surface.offsetWidth;
  }
  if (dock.getAttribute("data-dock-edge") !== nextEdge) {
    dock.setAttribute("data-dock-edge", nextEdge);
  }
  if (hiddenChanged) {
    dock.setAttribute("data-dock-hidden", nextHidden);
    if (dockHiddenByScroll) {
      // Generous fallback after full exit fade so Android Chrome never chops a delayed transition mid-flight.
      dockHideSettleTimer = setTimeout(() => {
        if (dockHiddenByScroll && dock.getAttribute("data-dock-hidden") === "true") {
          dock.setAttribute("data-dock-settled-hidden", "true");
        }
      }, 650);
    }
  }
}

function syncMobileOverlayState() {
  const backdrop = document.getElementById("mobile-sheet-backdrop");
  const inlinePopoverOpen = Boolean(state.mobileAppMode && hasOpenInlinePopover());
  if (inlinePopoverOpen && !inlinePopoverWasOpen) {
    inlinePopoverOpenScrollY = window.scrollY || 0;
  }
  inlinePopoverWasOpen = inlinePopoverOpen;
  if (backdrop) {
    backdrop.setAttribute("data-open", String(inlinePopoverOpen));
  }
  syncMobileDockVisibility();
}

function portalMobileMenus(toMobileHost) {
  const host = document.getElementById("mobile-sheet-host");
  if (!host) return;
  for (const { menuId, homeId } of MOBILE_PORTAL_MENUS) {
    const menu = document.getElementById(menuId);
    const home = document.getElementById(homeId);
    if (!menu || !home) continue;
    menu.style.left = "";
    menu.style.top = "";
    menu.style.right = "";
    menu.style.bottom = "";
    menu.style.transform = "";
    menu.style.transition = "";
    delete menu.dataset.side;
    delete menu.dataset.align;
    const parent = toMobileHost ? host : home;
    if (menu.parentElement !== parent) {
      const focused = menu.contains(document.activeElement) ? document.activeElement : null;
      parent.appendChild(menu);
      focused?.focus({ preventScroll: true });
    }
  }
}

function setMobileTab(nextTab) {
  const resolved = nextTab === "overview" && state.hasHero ? "overview" : "nodes";
  const changed = state.mobileTab !== resolved;
  state.mobileTab = resolved;
  const stage = document.getElementById("sg-stage");
  stage?.setAttribute("data-mobile-tab", resolved);

  const dockNodes = document.getElementById("dock-tab-nodes");
  const dockOverview = document.getElementById("dock-tab-overview");
  if (dockNodes) {
    if (resolved === "nodes") dockNodes.setAttribute("aria-current", "page");
    else dockNodes.removeAttribute("aria-current");
  }
  if (dockOverview) {
    if (resolved === "overview") dockOverview.setAttribute("aria-current", "page");
    else dockOverview.removeAttribute("aria-current");
  }
  dockHiddenByScroll = false;
  syncMobileDockVisibility();

  if (changed) {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
  if (resolved === "overview") {
    requestAnimationFrame(() => {
      renderMapMarkers();
      drawNetSlatsChartCanvas();
    });
  }
}

function syncMobileAppMode() {
  const isMobile = Boolean(mobileAppMedia && mobileAppMedia.matches);
  const changed = state.mobileAppMode !== isMobile;
  const prevWordmark = Boolean(state.settings.show_hero_wordmark);
  state.mobileAppMode = isMobile;
  applyDisplayPreferences();
  const stage = document.getElementById("sg-stage");
  stage?.setAttribute("data-mobile-app", String(isMobile));
  if (isIOSSafariBrowser) stage?.setAttribute("data-ios-safari", "true");
  else stage?.removeAttribute("data-ios-safari");
  stage?.setAttribute("data-mobile-tab", state.mobileTab);
  stage?.setAttribute("data-mobile-overview", state.settings.mobile_overview_inline ? "inline" : "tab");
  syncHeroWordmarkControl();

  portalMobileMenus(isMobile);
  const wordmarkWrap = document.getElementById("hero-wordmark-wrap");
  if (wordmarkWrap) {
    wordmarkWrap.dataset.overlap = String(isMobile ? true : state.hasHero);
  }
  if (!prevWordmark && state.settings.show_hero_wordmark) {
    renderStaticHeroWordmark(getConfiguredHeroTitle(), false);
  }
  if (changed) {
    overviewCarousel.lastLayoutSig = "";
    renderOverviewLayout();
    syncOverviewMergeLabel();
  }
  if (changed && !isMobile) {
    dockHiddenByScroll = false;
    requestAnimationFrame(() => {
      renderMapMarkers();
      drawNetSlatsChartCanvas();
    });
  }
  if (state.probeMenuOpen) clampMenuInViewport(document.getElementById("probe-status-root"), document.getElementById("probe-status-menu"), "bottom-start");
  if (state.viewOptionsOpen) clampMenuInViewport(document.getElementById("view-tabs-root"), document.getElementById("view-options-menu"));
  if (changed) renderSortSelect();
  else if (state.sortMenuOpen) clampMenuInViewport(document.getElementById("sort-select-root"), document.getElementById("sort-select-menu"));
  syncMobileOverlayState();
  scheduleNavbarFit();
}

function attachSheetSwipeDismiss(panelEl, { getScrollEl, modalEl, onClose }) {
  if (!panelEl) return;

  // iOS UISheetPresentationController-inspired state machine:
  // - Touch events with passive: false on touchmove intercept downward pull at scrollTop <= 0
  //   on the very first frame (preventing Safari/Chrome inner rubber-banding & pull-to-refresh).
  // - Supports continuous scroll-to-top -> pull-to-dismiss handoff within one unbroken gesture.
  // - Computes release velocity over a rolling 100ms window and evaluates projected landing
  //   position (WWDC Fluid Interfaces), cancelling dismiss if the user flicks back upward.
  const reducedMotionMedia = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  let mode = "idle"; // "idle" | "pending" | "scroll" | "drag" | "ignore"
  let activeTouchId = null;
  let activePointerId = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let dragOriginY = 0;
  let currentDy = 0;
  let startedOnHandleOrHead = false;
  let startedAtTop = false;
  let lockedScrollEl = null;
  let scrollAncestors = [];
  let samples = [];
  let settleTimer = 0;

  const isHeadInteractive = (target) =>
    Boolean(target?.closest?.("button, a, input, select, textarea, [role='switch'], [role='slider'], .sg-tactile-label"));
  const isNativeRangeOrInput = (target) =>
    Boolean(target?.closest?.("input[type='range'], select, textarea, [role='slider']"));

  const collectScrollAncestors = (target, rootScrollEl) => {
    const list = [];
    let el = target instanceof Element ? target : null;
    while (el && el !== panelEl) {
      const style = getComputedStyle(el);
      const oy = style.overflowY;
      if ((oy === "auto" || oy === "scroll" || oy === "overlay") && el.scrollHeight > el.clientHeight + 1) {
        list.push(el);
      }
      if (el === rootScrollEl) break;
      el = el.parentElement;
    }
    if (rootScrollEl && !list.includes(rootScrollEl)) {
      list.push(rootScrollEl);
    }
    return list;
  };

  const allScrollAncestorsAtTop = () =>
    scrollAncestors.every((el) => el.scrollTop <= 1);

  const unlockScrollEl = () => {
    if (lockedScrollEl) {
      lockedScrollEl.style.overflowY = "";
      lockedScrollEl = null;
    }
  };

  const setBackdropProgress = (dy) => {
    const sheetH = Math.max(200, panelEl.offsetHeight || 500);
    const progress = Math.max(0, Math.min(1, dy / (sheetH * 0.9)));
    const opacity = (1 - progress).toFixed(3);
    modalEl.setAttribute("data-dragging", "true");
    modalEl.style.setProperty("--sg-sheet-backdrop", opacity);
  };

  const clearBackdropDrag = () => {
    modalEl.removeAttribute("data-dragging");
    modalEl.style.removeProperty("--sg-sheet-backdrop");
  };

  const clearSettleTimer = () => {
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = 0;
    }
  };

  const scheduleTransitionCleanup = (durationMs) => {
    clearSettleTimer();
    const cleanup = () => {
      clearSettleTimer();
      panelEl.removeEventListener("transitionend", onEnd);
      if (mode !== "drag") {
        panelEl.style.transition = "";
      }
    };
    const onEnd = (ev) => {
      if (ev.target === panelEl && ev.propertyName === "transform") cleanup();
    };
    panelEl.addEventListener("transitionend", onEnd);
    settleTimer = setTimeout(cleanup, durationMs + 90);
  };

  const pushSample = (y, now) => {
    samples.push({ y, t: now });
    while (samples.length > 2 && now - samples[0].t > 100) {
      samples.shift();
    }
  };

  const computeReleaseVelocity = (endTime) => {
    const recent = samples.filter((s) => endTime - s.t <= 100);
    if (recent.length < 2) return 0;
    const last = recent[recent.length - 1];
    if (endTime - last.t > 80) return 0;
    // Walk backwards across the final consistent movement direction so a quick
    // direction reversal (e.g. pulling down then flicking back up to cancel)
    // is never masked by earlier samples in the opposite direction.
    let anchor = recent[recent.length - 2];
    const finalSign = Math.sign(last.y - anchor.y);
    for (let i = recent.length - 2; i >= 0; i--) {
      const prev = recent[i];
      if (last.t - prev.t > 80) break;
      const stepSign = Math.sign(recent[i + 1].y - prev.y);
      if (finalSign !== 0 && stepSign !== 0 && stepSign !== finalSign) break;
      anchor = prev;
    }
    const dt = last.t - anchor.t;
    return dt > 0 ? (last.y - anchor.y) / dt : 0;
  };

  const enterDragMode = (originY, now, scrollEl, lockInnerScroll) => {
    clearSettleTimer();
    mode = "drag";
    dragOriginY = originY;
    currentDy = 0;
    samples = [{ y: originY, t: now }];
    panelEl.style.transition = "none";
    if (lockInnerScroll && scrollEl && lockedScrollEl !== scrollEl) {
      scrollEl.scrollTop = 0;
      scrollEl.style.overflowY = "hidden";
      lockedScrollEl = scrollEl;
    }
    setBackdropProgress(0);
  };

  const applyDragPosition = (clientY, now) => {
    pushSample(clientY, now);
    const rawDy = clientY - dragOriginY;
    currentDy = Math.max(0, rawDy);
    panelEl.style.transform = `translate3d(0, ${currentDy}px, 0)`;
    setBackdropProgress(currentDy);
  };

  const finalizeGesture = (cancelled = false) => {
    const wasDragging = mode === "drag";
    mode = "idle";
    activeTouchId = null;
    activePointerId = null;
    unlockScrollEl();
    if (!wasDragging) {
      samples = [];
      return;
    }

    const endTime = performance.now();
    const velocityY = cancelled ? 0 : computeReleaseVelocity(endTime);
    const sheetH = Math.max(200, panelEl.offsetHeight || 500);
    const projectedY = currentDy + velocityY * 220;
    const distanceThreshold = Math.min(180, sheetH * 0.34);
    const projectedThreshold = Math.min(260, sheetH * 0.42);
    const flickingUp = velocityY < -0.25;
    const shouldDismiss = !cancelled && !flickingUp && (
      (velocityY >= 0.55 && currentDy >= 24) ||
      currentDy >= distanceThreshold ||
      (velocityY > 0.15 && currentDy >= 36 && projectedY >= projectedThreshold)
    );

    const isReduced = Boolean(reducedMotionMedia?.matches);
    clearBackdropDrag();

    if (shouldDismiss) {
      const remaining = Math.max(0, sheetH - currentDy);
      const speed = Math.max(0.65, velocityY);
      const exitMs = isReduced ? 1 : Math.round(Math.max(180, Math.min(340, (remaining / speed) * 0.75)));
      panelEl.style.transition = `transform ${exitMs}ms cubic-bezier(0.32, 0.72, 0, 1)`;
      panelEl.style.transform = "";
      scheduleTransitionCleanup(exitMs);
      onClose();
    } else {
      const snapMs = isReduced ? 1 : 360;
      if (currentDy > 0) {
        panelEl.style.transition = `transform ${snapMs}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        panelEl.style.transform = "";
        scheduleTransitionCleanup(snapMs);
      } else {
        panelEl.style.transition = "";
        panelEl.style.transform = "";
      }
    }
    currentDy = 0;
    samples = [];
  };

  // --- Primary Touch Handler (iOS Safari + Android Chrome) ---
  panelEl.addEventListener("touchstart", (e) => {
    if (!state.mobileAppMode) return;
    if (e.touches.length !== 1) {
      if (mode === "drag") finalizeGesture(true);
      return;
    }
    const target = e.target;
    if (isNativeRangeOrInput(target)) return;
    const touch = e.touches[0];
    const onHandle = Boolean(target?.closest?.(".sg-sheet-handle-bar"));
    const onDragHead = Boolean(target?.closest?.(".sg-sheet-drag-head")) && !isHeadInteractive(target);
    const scrollEl = getScrollEl ? getScrollEl() : panelEl;

    activeTouchId = touch.identifier;
    startX = touch.clientX;
    startY = touch.clientY;
    lastX = touch.clientX;
    lastY = touch.clientY;
    dragOriginY = touch.clientY;
    currentDy = 0;
    startedOnHandleOrHead = onHandle || onDragHead;
    scrollAncestors = startedOnHandleOrHead ? [] : collectScrollAncestors(target, scrollEl);
    startedAtTop = startedOnHandleOrHead || allScrollAncestorsAtTop();
    samples = [];

    if (onHandle) {
      enterDragMode(touch.clientY, performance.now(), scrollEl, false);
    } else {
      mode = "pending";
    }
  }, { passive: true });

  panelEl.addEventListener("touchmove", (e) => {
    if (activeTouchId === null || !state.mobileAppMode || mode === "idle" || mode === "ignore") return;
    if (e.touches.length > 1) {
      finalizeGesture(true);
      return;
    }
    let touch = null;
    for (let i = 0; i < e.touches.length; i++) {
      if (e.touches[i].identifier === activeTouchId) {
        touch = e.touches[i];
        break;
      }
    }
    if (!touch) return;

    const now = performance.now();
    const clientX = touch.clientX;
    const clientY = touch.clientY;
    const dx = clientX - startX;
    const dy = clientY - startY;
    const stepX = clientX - lastX;
    const stepY = clientY - lastY;
    lastX = clientX;
    lastY = clientY;
    const scrollEl = getScrollEl ? getScrollEl() : panelEl;

    if (mode === "pending") {
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy) * 1.15) {
        mode = "ignore";
        return;
      }
      if (Math.abs(dy) < 1.5) return;

      if (dy > 0 && dy >= Math.abs(dx) && (startedOnHandleOrHead || (startedAtTop && allScrollAncestorsAtTop()))) {
        // Intercept on the very first downward move frame before Safari/Chrome commits native rubber-band scroll.
        if (e.cancelable) e.preventDefault();
        enterDragMode(clientY, now, scrollEl, !e.cancelable);
        return;
      }
      if (startedOnHandleOrHead) {
        // Upward drag on the header does nothing (no bottom gap).
        mode = "ignore";
        return;
      }
      mode = "scroll";
    }

    if (mode === "scroll") {
      // Continuous iOS handoff: user scrolled back up to scrollTop <= 0 and keeps dragging down.
      if (stepY > 0 && Math.abs(stepY) >= Math.abs(stepX) && allScrollAncestorsAtTop()) {
        if (e.cancelable) e.preventDefault();
        enterDragMode(clientY, now, scrollEl, !e.cancelable);
      }
      return;
    }

    if (mode === "drag") {
      if (e.cancelable) e.preventDefault();
      applyDragPosition(clientY, now);
    }
  }, { passive: false });

  const onTouchEnd = (e) => {
    if (activeTouchId === null) return;
    let ended = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if (e.changedTouches[i].identifier === activeTouchId) {
        ended = true;
        break;
      }
    }
    if (!ended) return;
    finalizeGesture(e.type === "touchcancel");
  };

  panelEl.addEventListener("touchend", onTouchEnd, { passive: true });
  panelEl.addEventListener("touchcancel", onTouchEnd, { passive: true });

  // --- Secondary Non-Touch Pointer Fallback (Stylus / Mouse drag in narrow touch-emulated viewports) ---
  panelEl.addEventListener("pointerdown", (e) => {
    if (!state.mobileAppMode || e.pointerType === "touch") return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const target = e.target;
    if (isNativeRangeOrInput(target)) return;
    const onHandle = Boolean(target?.closest?.(".sg-sheet-handle-bar"));
    const onDragHead = Boolean(target?.closest?.(".sg-sheet-drag-head")) && !isHeadInteractive(target);
    const scrollEl = getScrollEl ? getScrollEl() : panelEl;
    scrollAncestors = (onHandle || onDragHead) ? [] : collectScrollAncestors(target, scrollEl);
    const atTop = onHandle || onDragHead || allScrollAncestorsAtTop();
    if (!onHandle && !onDragHead && (!atTop || isHeadInteractive(target))) return;

    activePointerId = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    lastX = e.clientX;
    lastY = e.clientY;
    startedOnHandleOrHead = onHandle || onDragHead;
    startedAtTop = atTop;
    if (onHandle) {
      enterDragMode(e.clientY, performance.now(), scrollEl, false);
    } else {
      mode = "pending";
    }
  });

  panelEl.addEventListener("pointermove", (e) => {
    if (activePointerId !== e.pointerId || e.pointerType === "touch" || !state.mobileAppMode) return;
    const now = performance.now();
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    const scrollEl = getScrollEl ? getScrollEl() : panelEl;
    if (mode === "pending") {
      if (dy > 6 && Math.abs(dy) > Math.abs(dx) * 1.2) {
        if (!startedOnHandleOrHead && !allScrollAncestorsAtTop()) {
          activePointerId = null;
          mode = "idle";
          return;
        }
        enterDragMode(e.clientY, now, scrollEl, false);
      } else if (Math.abs(dx) > 10 || dy < -6) {
        activePointerId = null;
        mode = "idle";
        return;
      } else {
        return;
      }
    }
    if (mode === "drag") {
      applyDragPosition(e.clientY, now);
    }
  });

  const onPointerEnd = (e) => {
    if (activePointerId !== e.pointerId || e.pointerType === "touch") return;
    finalizeGesture(e.type === "pointercancel");
  };
  panelEl.addEventListener("pointerup", onPointerEnd);
  panelEl.addEventListener("pointercancel", onPointerEnd);
}

function initMobileAppShell() {
  syncMobileAppMode();
  if (mobileAppMedia?.addEventListener) {
    mobileAppMedia.addEventListener("change", syncMobileAppMode);
  }
  if (narrowOverviewMedia?.addEventListener) {
    narrowOverviewMedia.addEventListener("change", () => {
      overviewCarousel.lastLayoutSig = "";
      renderOverviewLayout();
      requestAnimationFrame(() => {
        renderMapMarkers();
        drawNetSlatsChartCanvas();
      });
    });
  }

  const backdropEl = document.getElementById("mobile-sheet-backdrop");
  if (backdropEl) {
    let bdTouchId = null;
    let bdStartX = 0;
    let bdStartY = 0;
    let bdSwiped = false;
    backdropEl.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) return;
      bdTouchId = e.touches[0].identifier;
      bdStartX = e.touches[0].clientX;
      bdStartY = e.touches[0].clientY;
      bdSwiped = false;
    }, { passive: true });
    backdropEl.addEventListener("touchmove", (e) => {
      if (bdTouchId === null || bdSwiped) return;
      for (let i = 0; i < e.touches.length; i++) {
        if (e.touches[i].identifier === bdTouchId) {
          const dx = e.touches[i].clientX - bdStartX;
          const dy = e.touches[i].clientY - bdStartY;
          if (Math.hypot(dx, dy) > 8) {
            bdSwiped = true;
            closeAllInlineSheets();
          }
          break;
        }
      }
    }, { passive: true });
    const resetBdTouch = () => { bdTouchId = null; };
    backdropEl.addEventListener("touchend", resetBdTouch, { passive: true });
    backdropEl.addEventListener("touchcancel", resetBdTouch, { passive: true });
    backdropEl.addEventListener("wheel", () => {
      if (hasOpenInlinePopover()) closeAllInlineSheets();
    }, { passive: true });
    backdropEl.addEventListener("click", (e) => {
      e.stopPropagation();
      if (bdSwiped) {
        bdSwiped = false;
        return;
      }
      closeAllInlineSheets();
    });
  }

  document.getElementById("dock-tab-nodes")?.addEventListener("click", () => {
    closeAllInlineSheets();
    if (state.settings.mobile_overview_inline) {
      const reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
      window.scrollTo({ top: 0, behavior: reducedMotion ? "instant" : "smooth" });
      return;
    }
    setMobileTab("nodes");
  });
  document.getElementById("dock-tab-overview")?.addEventListener("click", () => {
    closeAllInlineSheets();
    setMobileTab("overview");
  });
  document.getElementById("dock-btn-managed")?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeAllInlineSheets();
    setDrawerOpen(!state.drawerOpen, e.currentTarget);
  });
  document.getElementById("dock-btn-auth")?.addEventListener("click", (e) => {
    e.stopPropagation();
    closeAllInlineSheets();
    openAuthModal(e.currentTarget);
  });

  // Mark initial reveal animation done cleanly so CSS keyframes never contend with scroll transitions on iOS Safari.
  const mobileDockEl = document.getElementById("mobile-dock");
  const mobileDockSurfaceEl = mobileDockEl?.querySelector(".sg-mobile-dock-surface") || mobileDockEl;
  mobileDockEl?.addEventListener("animationend", (e) => {
    if (e.animationName === "sg-dock-reveal-in") {
      mobileDockEl.setAttribute("data-dock-revealed", "true");
    }
  });
  mobileDockEl?.addEventListener("transitionend", (e) => {
    if (e.target !== mobileDockSurfaceEl) return;
    if (e.propertyName === "transform" && mobileDockEl.getAttribute("data-dock-edge") === "true") {
      mobileDockEl.setAttribute("data-dock-edge", "false");
    }
    if (e.propertyName === "opacity" && dockHiddenByScroll && mobileDockEl.getAttribute("data-dock-hidden") === "true") {
      clearTimeout(dockHideSettleTimer);
      requestAnimationFrame(() => {
        if (dockHiddenByScroll && mobileDockEl.getAttribute("data-dock-hidden") === "true") {
          mobileDockEl.setAttribute("data-dock-settled-hidden", "true");
        }
      });
    }
  });

  // Helper: evaluate iOS Safari address-bar collapse state (shown when expanded, hidden when collapsed/collapsing).
  const getScrollBounds = () => {
    const vh = window.innerHeight || 0;
    const maxScrollY = Math.max(0, document.documentElement.scrollHeight - vh);
    const rawY = window.scrollY || 0;
    const y = Math.max(0, Math.min(maxScrollY, rawY));
    return { vh, maxScrollY, rawY, y };
  };

  const syncIOSSafariBarDock = ({ instant = false } = {}) => {
    if (!state.mobileAppMode) return false;
    const bar = readIOSSafariBarState();
    if (!bar.collapsible) return false;
    const { maxScrollY, y } = getScrollBounds();
    const atBottom = maxScrollY > 40 && y >= maxScrollY - 20;
    if (!atBottom && y < maxScrollY - 48) {
      bottomPullRevealed = false;
    }
    let nextHidden;
    if (maxScrollY <= 40) {
      nextHidden = false;
    } else if (bar.collapsed) {
      nextHidden = !(atBottom && bottomPullRevealed);
    } else if (atBottom && dockHiddenByScroll && !bottomPullRevealed) {
      // Unified bottom rule: do not auto-show just from reaching the bottom; require an intentional bottom pull.
      nextHidden = true;
    } else {
      nextHidden = false;
    }
    if (dockHiddenByScroll !== nextHidden || (instant && nextHidden)) {
      dockHiddenByScroll = nextHidden;
      syncMobileDockVisibility({ fast: !nextHidden && y <= 40, instant });
    }
    return true;
  };

  if (isIOSSafariBrowser) {
    const probes = ensureIOSViewportProbes();
    const syncOpenIOSSheets = () => {
      for (const dlg of sheetDialogs) {
        if (dlg?.open) syncIOSSheetGeometry(dlg);
      }
    };
    for (const dlg of sheetDialogs) {
      dlg?.addEventListener("touchmove", (e) => {
        if (state.mobileAppMode && e.target === dlg && e.cancelable) {
          e.preventDefault();
        }
      }, { passive: false });
      dlg?.addEventListener("close", () => {
        if (dlg.open) return;
        if (!dlg.hasAttribute("aria-modal")) {
          syncStageBackgroundInert();
          return;
        }
        dlg.removeAttribute("aria-modal");
        dlg.style.removeProperty("--sg-ios-sheet-top");
        dlg.style.removeProperty("--sg-ios-sheet-vh");
        dlg.style.removeProperty("--sg-ios-sheet-bleed");
        const invoker = iosSheetInvokers.get(dlg);
        iosSheetInvokers.delete(dlg);
        iosSheetFocus.delete(dlg);
        if (!openIOSSheet()) {
          if (invoker?.isConnected && invoker.getClientRects().length) {
            pendingSheetFocus = invoker;
          } else if (dlg === authModalEl && state.loggedIn) {
            pendingSheetFocus = document.getElementById(state.mobileAppMode ? "dock-btn-admin" : "btn-admin");
          } else {
            pendingSheetFocus = document.getElementById("search-input");
          }
        }
        syncStageBackgroundInert();
      });
    }
    if (probes && typeof ResizeObserver === "function") {
      const barRo = new ResizeObserver(() => {
        syncIOSSafariBarDock();
        syncOpenIOSSheets();
      });
      barRo.observe(probes.dvh);
    }
    window.addEventListener("resize", () => {
      syncIOSSafariBarDock();
      syncOpenIOSSheets();
    }, { passive: true });
    window.visualViewport?.addEventListener("resize", () => {
      syncIOSSafariBarDock();
      syncOpenIOSSheets();
    }, { passive: true });
    window.visualViewport?.addEventListener("scroll", () => {
      syncOpenIOSSheets();
    }, { passive: true });
    window.addEventListener("scroll", () => {
      if (openIOSSheet()) syncOpenIOSSheets();
    }, { passive: true });
    // If Safari is already in collapsed state on initial load, keep dock hidden immediately without flashing.
    syncIOSSafariBarDock({ instant: true });
  }

  // Unified bottom-pull reveal (Android & iOS): arriving at the bottom keeps the dock hidden;
  // pulling downward again while already at the bottom reveals the dock cleanly.
  let bottomPullTouchId = null;
  let bottomPullStartY = 0;
  let bottomPullStartX = 0;
  window.addEventListener("touchstart", (e) => {
    if (!state.mobileAppMode || !dockHiddenByScroll || e.touches.length !== 1) {
      bottomPullTouchId = null;
      return;
    }
    if (state.drawerOpen || state.selectedNodeId || authModalEl?.open) {
      bottomPullTouchId = null;
      return;
    }
    const { maxScrollY, y } = getScrollBounds();
    if (maxScrollY > 40 && y >= maxScrollY - 20) {
      bottomPullTouchId = e.touches[0].identifier;
      bottomPullStartY = e.touches[0].clientY;
      bottomPullStartX = e.touches[0].clientX;
    } else {
      bottomPullTouchId = null;
    }
  }, { passive: true });
  window.addEventListener("touchmove", (e) => {
    if (bottomPullTouchId === null || !state.mobileAppMode || !dockHiddenByScroll) return;
    const touch = Array.from(e.touches).find((t) => t.identifier === bottomPullTouchId);
    if (!touch) return;
    const pullDownIntent = bottomPullStartY - touch.clientY;
    const driftX = Math.abs(touch.clientX - bottomPullStartX);
    if (pullDownIntent > 28 && pullDownIntent > driftX * 1.2) {
      bottomPullTouchId = null;
      bottomPullRevealed = true;
      dockHiddenByScroll = false;
      syncMobileDockVisibility({ fast: true });
    }
  }, { passive: true });
  const resetBottomPull = () => { bottomPullTouchId = null; };
  window.addEventListener("touchend", resetBottomPull, { passive: true });
  window.addEventListener("touchcancel", resetBottomPull, { passive: true });

  // Smart scroll hide/show for Mobile Floating App Dock
  let lastScrollY = Math.max(0, window.scrollY || 0);
  let lastViewportH = window.innerHeight || 0;
  let scrollAccum = 0;
  let scrollRaf = 0;
  let lastDockShowAt = 0;
  window.addEventListener("scroll", () => {
    if (!state.mobileAppMode || openIOSSheet()) return;
    if (hasOpenInlinePopover()) {
      const active = document.activeElement;
      const focusedInsidePopover = active.closest("#mobile-sheet-host");
      if (!focusedInsidePopover && Math.abs((window.scrollY || 0) - inlinePopoverOpenScrollY) > 6) {
        closeAllInlineSheets();
      }
    }
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      const { vh, maxScrollY, rawY, y } = getScrollBounds();
      const delta = y - lastScrollY;
      lastScrollY = y;

      if (maxScrollY <= 40) {
        bottomPullRevealed = false;
        scrollAccum = 0;
        if (dockHiddenByScroll) {
          dockHiddenByScroll = false;
          syncMobileDockVisibility({ fast: false });
        }
        return;
      }

      const atBottom = y >= maxScrollY - 20;
      if (y < maxScrollY - 48) {
        bottomPullRevealed = false;
      }

      // iOS Safari: drive visibility from address-bar collapse state (+ unified bottom rule).
      if (isIOSSafariBrowser && readIOSSafariBarState().collapsible) {
        if (atBottom && delta > 0 && !bottomPullRevealed && !dockHiddenByScroll) {
          dockHiddenByScroll = true;
          syncMobileDockVisibility({ fast: false });
          return;
        }
        syncIOSSafariBarDock();
        return;
      }

      // Android / non-collapsible mobile browsers: ignore toolbar height jumps.
      if (Math.abs(vh - lastViewportH) > 10) {
        lastViewportH = vh;
        scrollAccum = 0;
        if (y <= 40 && dockHiddenByScroll) {
          dockHiddenByScroll = false;
          lastDockShowAt = performance.now();
          syncMobileDockVisibility({ fast: true });
        }
        return;
      }

      // Top edge: bring dock back smoothly.
      if (y <= 40) {
        scrollAccum = 0;
        if (dockHiddenByScroll) {
          dockHiddenByScroll = false;
          lastDockShowAt = performance.now();
          syncMobileDockVisibility({ fast: true });
        }
        return;
      }

      // Unified bottom rule: reaching the bottom does NOT show the dock (wait for a second pull at bottom).
      if (atBottom) {
        scrollAccum = 0;
        if (delta > 0 && !bottomPullRevealed && !dockHiddenByScroll) {
          dockHiddenByScroll = true;
          syncMobileDockVisibility({ fast: false });
        }
        return;
      }

      // Ignore rubber-band overscroll outside [0, maxScrollY].
      if (rawY < 0 || rawY > maxScrollY) {
        scrollAccum = 0;
        return;
      }

      if ((delta > 0 && scrollAccum < 0) || (delta < 0 && scrollAccum > 0)) {
        scrollAccum = 0;
      }
      scrollAccum += delta;
      const now = performance.now();
      if (scrollAccum > 18 && y > 56 && !dockHiddenByScroll && now - lastDockShowAt > 180) {
        dockHiddenByScroll = true;
        scrollAccum = 0;
        syncMobileDockVisibility({ fast: false });
      } else if (scrollAccum < -14 && dockHiddenByScroll) {
        dockHiddenByScroll = false;
        scrollAccum = 0;
        lastDockShowAt = now;
        syncMobileDockVisibility({ fast: false });
      }
    });
  }, { passive: true });

  // Swipe-down dismiss for the 3 mobile Bottom Sheets (bottom-dock & full-content sheets).
  // Non-bottom controls (#probe-status-menu, #view-options-menu, #sort-select-menu) stay anchored in-place as iOS popovers.
  attachSheetSwipeDismiss(managedDrawerPanelEl, {
    modalEl: managedDrawerEl,
    getScrollEl: () => managedDrawerPanelEl?.querySelector(".sg-scroll-thin"),
    onClose: () => setDrawerOpen(false),
  });
  attachSheetSwipeDismiss(detailCardEl, {
    modalEl: detailModalEl,
    getScrollEl: () => getDetailScrollEl(),
    onClose: () => dismissDetailModal(),
  });
  attachSheetSwipeDismiss(authDialogEl, {
    modalEl: authModalEl,
    getScrollEl: () => authDialogEl,
    onClose: () => closeAuthModal(),
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", () => {
      if (!state.mobileAppMode) return;
      if (state.probeMenuOpen) clampMenuInViewport(document.getElementById("probe-status-root"), document.getElementById("probe-status-menu"), "bottom-start");
      if (state.viewOptionsOpen) clampMenuInViewport(document.getElementById("view-tabs-root"), document.getElementById("view-options-menu"));
      if (state.sortMenuOpen) clampMenuInViewport(document.getElementById("sort-select-root"), document.getElementById("sort-select-menu"));
    });
  }
}

initMobileAppShell();
initNavbarAdaptiveFit();

// rAF-throttled resize to avoid redundant canvas re-rasterization
let resizeRaf = 0;
window.addEventListener("resize", () => {
  if (resizeRaf) return;
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0;
    renderMapMarkers();
    drawNetSlatsChartCanvas();
    if (state.selectedNodeId) {
      drawDetailSlatsChartCanvas();
      drawDetailNetSlatsCanvas();
    }
    if (state.probeMenuOpen) clampMenuInViewport(document.getElementById("probe-status-root"), document.getElementById("probe-status-menu"), "bottom-start");
    if (state.viewOptionsOpen) clampMenuInViewport(document.getElementById("view-tabs-root"), document.getElementById("view-options-menu"));
    if (state.sortMenuOpen) clampMenuInViewport(document.getElementById("sort-select-root"), document.getElementById("sort-select-menu"));
    if (isOverviewCarouselActive()) {
      const selectedIndex = getSelectedOverviewSlideIndex();
      scrollOverviewCarouselTo(selectedIndex >= 0 ? selectedIndex : overviewCarousel.activeIndex, { instant: true });
    }
  });
});


// ---- Custom Hero Slogan + Continuous React Bits Shuffle Morph ("N个节点离线" -> Custom Slogan) ----
// Exact tuned Shuffle params: shuffleDirection="up", animationMode="random", duration=0.9s,
// maxDelay=0.45s, scrambleCharset="qertyuiopasdfhjklzxcvbn", motionBlur=true,
// shuffleTimes=2, ease="expo.out", triggerOnHover=false (keeps System font & smoky ink)
function getConfiguredHeroTitle() {
  const raw = (state.settings.hero_title || "").trim();
  return raw || "Komari Pane";
}

function getOfflineAlertText(offlineCount) {
  if (state.lang === "en") {
    return `${offlineCount} ${offlineCount === 1 ? "Node" : "Nodes"} Offline`;
  }
  return `${offlineCount}个节点离线`;
}

function clearHeroWordmarkTimers() {
  heroWordmarkCtrl.runId += 1;
  if (heroWordmarkCtrl.holdTimer) {
    clearTimeout(heroWordmarkCtrl.holdTimer);
    heroWordmarkCtrl.holdTimer = 0;
  }
  if (heroWordmarkCtrl.rafId) {
    cancelAnimationFrame(heroWordmarkCtrl.rafId);
    heroWordmarkCtrl.rafId = 0;
  }
  return heroWordmarkCtrl.runId;
}

function renderStaticHeroWordmark(text, isAlert = false) {
  const el = document.getElementById("hero-wordmark");
  const defs = document.getElementById("sg-shuffle-defs");
  if (!el) return;
  el.innerHTML = "";
  if (defs) defs.innerHTML = "";
  el.setAttribute("aria-label", text);

  const cls = isAlert ? "sg-hero-wordmark-alert" : "sg-hero-wordmark-ink";
  Array.from(text).forEach((char) => {
    if (char === " ") {
      const sp = document.createElement("span");
      sp.className = "sg-shuffle-space";
      sp.innerHTML = "&nbsp;";
      el.appendChild(sp);
      return;
    }
    const cell = document.createElement("span");
    cell.className = "sg-shuffle-cell";
    const track = document.createElement("span");
    track.className = "sg-shuffle-track";
    const glyph = document.createElement("span");
    glyph.className = `sg-shuffle-glyph ${cls}`;
    glyph.textContent = char;
    track.appendChild(glyph);
    cell.appendChild(track);
    el.appendChild(cell);
  });
}

// Measure exact center-relative X coordinates for every non-space character so morph has ZERO flexbox reflow jitter
function measureHeroLayout(el, text) {
  const style = getComputedStyle(el);
  const fontSizePx = parseFloat(style.fontSize) || 48;
  const spacePx = fontSizePx * 0.42;
  const marginHalfPx = fontSizePx * 0.055;
  const elRectW = el.getBoundingClientRect().width;
  const scaleX = el.offsetWidth > 0 && elRectW > 0 ? elRectW / el.offsetWidth : 1;

  const probe = document.createElement("span");
  probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;white-space:pre;line-height:1;";
  el.appendChild(probe);

  const cache = new Map();
  const getW = (ch) => {
    if (ch === " ") return spacePx;
    if (cache.has(ch)) return cache.get(ch);
    probe.textContent = ch;
    const w = probe.getBoundingClientRect().width / scaleX;
    cache.set(ch, w);
    return w;
  };

  const glyphs = [];
  let cursor = 0;
  for (const ch of Array.from(text)) {
    const w = getW(ch);
    const centerX = cursor + marginHalfPx + w * 0.5;
    cursor += w + marginHalfPx * 2;
    if (ch !== " ") {
      glyphs.push({ char: ch, w, centerX });
    }
  }
  probe.remove();

  const halfTotal = cursor * 0.5;
  for (const g of glyphs) g.centerX -= halfTotal;
  return { glyphs, totalWidth: cursor, fontSizePx };
}

// In-Flow Anchor + Out-of-Flow Echo React Bits Shuffle Engine:
// 1. Each permanent target glyph (.sg-shuffle-glyph) sits IN NORMAL FLOW at y=0 inside .sg-shuffle-track,
//    with constant base identity `translate: 0px` on both .sg-shuffle-cell and .sg-shuffle-track
//    (stacking context, clip-path, and box height NEVER change during or after animation).
// 2. Temporary scramble/source glyphs (.sg-shuffle-echo) are out-of-flow `position: absolute` above y=0
//    spaced at exact integer pixel stride `slotStepPx` (0.000px subpixel accumulation, zero descender bleed).
// 3. Shared discrete SVG blur steps (like official React Bits Shuffle) detach `filter` as soon as velocity
//    settles (u >= 0.50, while still in motion), eliminating offscreen filter surface snapping on late chars.
// 4. Exact C^4 `quintOut` curve reaches <0.15px by u=0.75 and exact 0.000px at u=1 without expoOut's 350ms droop.
function runHeroShuffleTransition(fromText, toText, runId, holdBeforeMorphMs = 0, { startLeadMs = 0 } = {}) {
  const el = document.getElementById("hero-wordmark");
  const defs = document.getElementById("sg-shuffle-defs");
  if (!el || runId !== heroWordmarkCtrl.runId) return;

  const charset = "qertyuiopasdfhjklzxcvbn";
  const narrowCharset = "ijlrtf";
  const shuffleTimes = 2;
  const durationMs = 780;
  const maxDelayMs = 340;
  const motionBlur = true;
  const BLUR_STEPS = 10;
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  if (reducedMotion) {
    if (fromText && holdBeforeMorphMs > 0) {
      renderStaticHeroWordmark(fromText, true);
      heroWordmarkCtrl.holdTimer = setTimeout(() => {
        heroWordmarkCtrl.holdTimer = 0;
        if (runId !== heroWordmarkCtrl.runId) return;
        renderStaticHeroWordmark(toText, false);
      }, holdBeforeMorphMs);
    } else {
      renderStaticHeroWordmark(toText, false);
    }
    return;
  }

  const pickRandomFrom = (pool, exclude) => {
    let ch = pool[Math.floor(Math.random() * pool.length)];
    while (ch === exclude && pool.length > 1) {
      ch = pool[Math.floor(Math.random() * pool.length)];
    }
    return ch;
  };

  const isMorph = Boolean(fromText);
  const svgNS = "http://www.w3.org/2000/svg";
  const quintOut = (u) => (u >= 1 ? 1 : 1 - Math.pow(1 - u, 5));
  const easeInOutCubic = (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

  el.innerHTML = "";
  if (defs) defs.innerHTML = "";
  el.setAttribute("aria-label", isMorph ? fromText : toText);

  if (motionBlur && defs) {
    const blurMax = 5.2;
    for (let k = 1; k <= BLUR_STEPS; k++) {
      const filter = document.createElementNS(svgNS, "filter");
      filter.setAttribute("id", `sg-shuffle-blur-${runId}-${k}`);
      filter.setAttribute("x", "-15%");
      filter.setAttribute("y", "-90%");
      filter.setAttribute("width", "130%");
      filter.setAttribute("height", "280%");
      filter.setAttribute("color-interpolation-filters", "sRGB");
      const blur = document.createElementNS(svgNS, "feGaussianBlur");
      const amount = (blurMax * Math.pow(k / BLUR_STEPS, 1.4)).toFixed(2);
      blur.setAttribute("stdDeviation", `0 ${amount}`);
      filter.appendChild(blur);
      defs.appendChild(filter);
    }
  }

  const fromG = isMorph ? measureHeroLayout(el, fromText).glyphs : [];

  // 1) Render permanent responsive flex cells with real in-flow target glyphs at y=0
  const toCells = [];
  Array.from(toText).forEach((char) => {
    if (char === " ") {
      const sp = document.createElement("span");
      sp.className = "sg-shuffle-space";
      sp.innerHTML = "&nbsp;";
      el.appendChild(sp);
      return;
    }
    const cell = document.createElement("span");
    cell.className = "sg-shuffle-cell";
    const track = document.createElement("span");
    track.className = "sg-shuffle-track";
    const glyph = document.createElement("span");
    glyph.className = "sg-shuffle-glyph sg-hero-wordmark-ink";
    glyph.textContent = char;
    track.appendChild(glyph);
    cell.appendChild(track);
    el.appendChild(cell);
    toCells.push({ char, cell, track });
  });

  const stageRect = el.getBoundingClientRect();
  const scaleX = el.offsetWidth > 0 && stageRect.width > 0 ? stageRect.width / el.offsetWidth : 1;
  const stageMidX = stageRect.left + stageRect.width * 0.5;
  const cellH = el.offsetHeight || (parseFloat(getComputedStyle(el).fontSize) || 48) * 1.08;
  // Exact integer pixel stride guarantees 0.000px subpixel drift and keeps upper descenders clear of top clip
  const slotStepPx = Math.max(1, Math.ceil(cellH * 1.18));

  toCells.forEach((entry) => {
    const r = entry.cell.getBoundingClientRect();
    entry.centerX = (r.left + r.width * 0.5 - stageMidX) / scaleX;
    entry.w = r.width / scaleX;
  });

  const m = fromG.length;
  const n = toCells.length;
  const pairCount = isMorph ? Math.min(m, n) : 0;
  const fromStart = Math.floor((m - pairCount) / 2);
  const toStart = Math.floor((n - pairCount) / 2);
  const maxAbsToX = Math.max(1, ...toCells.map((g) => Math.abs(g.centerX)));
  const maxAbsFromX = Math.max(1, ...fromG.map((g) => Math.abs(g.centerX)));

  const actors = [];

  const populateEchoes = (track, upperSlots) => {
    const steps = Math.max(1, upperSlots.length);
    const echoNodes = [];
    upperSlots.forEach(({ glyph, isAlert }, idx) => {
      const echo = document.createElement("span");
      echo.className = "sg-shuffle-echo";
      echo.style.top = `${-(steps - idx) * slotStepPx}px`;
      if (glyph) {
        const inner = document.createElement("span");
        inner.className = `sg-shuffle-glyph ${isAlert ? "sg-hero-wordmark-alert" : "sg-hero-wordmark-ink"}`;
        inner.textContent = glyph;
        echo.appendChild(inner);
      }
      track.insertBefore(echo, track.firstChild);
      echoNodes.push(echo);
    });
    const startY = steps * slotStepPx;
    track.style.translate = `0px ${startY}px`;
    return { echoNodes, startY, blurLevel: 0 };
  };

  // 2) Configure upper scramble echoes + FLIP starting X offsets on every permanent cell
  toCells.forEach((entry, i) => {
    const pool = "ijlrtfI1|.,!:".includes(entry.char) ? narrowCharset : charset;
    let prev = entry.char.toLowerCase();

    if (!isMorph) {
      const upperSlots = [];
      for (let s = 0; s <= shuffleTimes; s++) {
        const next = pickRandomFrom(pool, prev);
        upperSlots.push({ glyph: next, isAlert: false });
        prev = next;
      }
      const built = populateEchoes(entry.track, upperSlots);
      actors.push({
        kind: "direct",
        cell: entry.cell,
        track: entry.track,
        ...built,
        startDx: 0,
        delayMs: Math.random() * maxDelayMs,
        reelDurationMs: durationMs,
        done: false,
      });
      return;
    }

    const isPaired = i >= toStart && i < toStart + pairCount;
    if (isPaired) {
      const fg = fromG[fromStart + (i - toStart)];
      const upperSlots = [{ glyph: fg.char, isAlert: true }];
      for (let s = 0; s < shuffleTimes; s++) {
        const next = pickRandomFrom(pool, prev);
        upperSlots.push({ glyph: next, isAlert: false });
        prev = next;
      }
      const built = populateEchoes(entry.track, upperSlots);
      const startDx = fg.centerX - entry.centerX;
      entry.cell.style.translate = `${startDx.toFixed(2)}px 0px`;
      const centerDelayCap = n > m ? 180 : n < m ? 220 : 280;
      actors.push({
        kind: "pair",
        cell: entry.cell,
        track: entry.track,
        ...built,
        startDx,
        delayMs: Math.random() * centerDelayCap,
        reelDurationMs: durationMs,
        done: false,
      });
    } else {
      const upperSlots = [{ glyph: "", isAlert: false }];
      for (let s = 0; s < shuffleTimes; s++) {
        const next = pickRandomFrom(pool, prev);
        upperSlots.push({ glyph: next, isAlert: false });
        prev = next;
      }
      const built = populateEchoes(entry.track, upperSlots);
      const normDist = Math.abs(entry.centerX) / maxAbsToX;
      const dirSign = entry.centerX >= 0 ? 1 : -1;
      const startDx = -dirSign * 14;
      entry.cell.style.translate = `${startDx.toFixed(2)}px 0px`;
      entry.cell.style.opacity = "0";
      actors.push({
        kind: "enter",
        cell: entry.cell,
        track: entry.track,
        ...built,
        startDx,
        delayMs: 35 + normDist * 135 + Math.random() * 110,
        reelDurationMs: durationMs,
        done: false,
      });
    }
  });

  // 3) Lightweight out-of-flow exit cells when custom slogan is shorter than offline alert (n < m)
  if (isMorph && n < m) {
    for (let j = 0; j < m; j++) {
      if (j >= fromStart && j < fromStart + pairCount) continue;
      const fg = fromG[j];
      const cell = document.createElement("span");
      cell.className = "sg-shuffle-exit-cell";
      const boxW = fg.w + 2;
      cell.style.width = `${boxW.toFixed(2)}px`;
      const baseOffset = fg.centerX - boxW * 0.5;
      cell.style.translate = `${baseOffset.toFixed(2)}px 0px`;

      const track = document.createElement("span");
      track.className = "sg-shuffle-track";
      const spacer = document.createElement("span");
      spacer.className = "sg-shuffle-glyph invisible select-none";
      spacer.textContent = fg.char;
      track.appendChild(spacer);
      cell.appendChild(track);
      el.appendChild(cell);

      const upperSlots = [
        { glyph: fg.char, isAlert: true },
        { glyph: pickRandomFrom(charset, fg.char.toLowerCase()), isAlert: true },
      ];
      const built = populateEchoes(track, upperSlots);
      const normEdge = 1 - Math.abs(fg.centerX) / maxAbsFromX;
      const dirSign = fg.centerX >= 0 ? 1 : -1;
      actors.push({
        kind: "exit",
        cell,
        track,
        ...built,
        baseOffset,
        startDx: 0,
        exitShift: -dirSign * 10,
        delayMs: normEdge * 70 + Math.random() * 80,
        reelDurationMs: 480,
        done: false,
      });
    }
  }

  const glideDurationMs = 540;

  const applyBlurLevel = (item, nextLevel) => {
    if (!motionBlur || !defs || nextLevel === item.blurLevel) return;
    item.blurLevel = nextLevel;
    item.track.style.filter = nextLevel > 0 ? `url(#sg-shuffle-blur-${runId}-${nextLevel})` : "";
  };

  function beginRoll(startLeadMs) {
    if (runId !== heroWordmarkCtrl.runId) return;
    el.setAttribute("aria-label", toText);
    const startEpoch = performance.now() + startLeadMs;

    function tick(now) {
      if (runId !== heroWordmarkCtrl.runId) return;
      const totalElapsed = now - startEpoch;
      const glideU = isMorph ? Math.min(1, Math.max(0, totalElapsed / glideDurationMs)) : 1;
      const glideP = easeInOutCubic(glideU);

      let anyActive = glideU < 1;

      for (const item of actors) {
        if (isMorph) {
          if (item.kind === "exit") {
            const x = item.baseOffset + item.exitShift * glideP;
            item.cell.style.translate = `${x.toFixed(2)}px 0px`;
          } else if (glideU >= 1) {
            if (item.cell.style.translate !== "0px") item.cell.style.translate = "0px";
          } else {
            const dx = item.startDx * (1 - glideP);
            item.cell.style.translate = `${dx.toFixed(2)}px 0px`;
          }
        }

        if (item.done) continue;
        const elapsed = totalElapsed - item.delayMs;
        if (elapsed <= 0) {
          anyActive = true;
          continue;
        }

        const u = Math.min(1, elapsed / item.reelDurationMs);
        const progress = quintOut(u);
        const curY = u >= 1 ? 0 : item.startY * (1 - progress);
        item.track.style.translate = curY <= 0.02 ? "0px" : `0px ${curY.toFixed(2)}px`;

        if (item.kind === "enter") {
          item.cell.style.opacity = u >= 0.45 ? "" : `${Math.min(1, progress * 3.2).toFixed(3)}`;
        } else if (item.kind === "exit") {
          item.cell.style.opacity = `${Math.max(0, 1 - progress * 1.35).toFixed(3)}`;
        }

        // Velocity factor (1 - u)^4 drops below 1 step around u=0.46 -> filter detaches WHILE STILL IN MOTION,
        // so the entire settling phase (u=0.48..1.00) renders via native unfiltered glyph rasterization!
        const velNorm = u >= 1 ? 0 : Math.pow(1 - u, 4);
        const level = velNorm < 0.08 ? 0 : Math.min(BLUR_STEPS, Math.round(velNorm * BLUR_STEPS));
        applyBlurLevel(item, level);

        if (u >= 1) {
          item.done = true;
          applyBlurLevel(item, 0);
          item.track.style.translate = "0px";
          if (item.kind !== "exit") item.cell.style.opacity = "";
        } else {
          anyActive = true;
        }
      }

      if (anyActive) {
        heroWordmarkCtrl.rafId = requestAnimationFrame(tick);
      } else {
        heroWordmarkCtrl.rafId = 0;
        // Prune out-of-flow absolute echoes & exit overlays AFTER all tracks are settled:
        // zero height/transform/clip-path/layer change on any target glyph!
        for (const item of actors) {
          if (item.kind === "exit") {
            item.cell.remove();
          } else {
            for (const echo of item.echoNodes) echo.remove();
          }
        }
        if (defs) defs.innerHTML = "";
      }
    }

    heroWordmarkCtrl.rafId = requestAnimationFrame(tick);
  }

  if (isMorph && holdBeforeMorphMs > 0) {
    heroWordmarkCtrl.holdTimer = setTimeout(() => {
      heroWordmarkCtrl.holdTimer = 0;
      beginRoll(0);
    }, holdBeforeMorphMs);
  } else {
    beginRoll(startLeadMs);
  }
}

function initHeroWordmarkShuffle({ startLeadMs = 0 } = {}) {
  const runId = clearHeroWordmarkTimers();
  const targetTitle = getConfiguredHeroTitle();
  if (!state.settings.show_hero_wordmark) {
    renderStaticHeroWordmark(targetTitle, false);
    return;
  }
  const offlineCount = state.nodes.filter((n) => !n.online).length;

  if (offlineCount > 0) {
    runHeroShuffleTransition(getOfflineAlertText(offlineCount), targetTitle, runId, 2000, { startLeadMs: 0 });
  } else {
    runHeroShuffleTransition(null, targetTitle, runId, 0, { startLeadMs });
  }
}

// Bind hero wordmark visibility toggle (desktop & mobile, all visitors)
const swHeroWordmark = document.getElementById("sw-hero-wordmark");
if (swHeroWordmark) {
  swHeroWordmark.addEventListener("click", () => {
    const nextVal = !state.settings.show_hero_wordmark;
    setDisplayPreferences({ show_hero_wordmark: nextVal });
    if (nextVal) {
      requestAnimationFrame(() => initHeroWordmarkShuffle());
    }
  });
}

// Bind custom hero_title input (editable only when logged in) & replay button inside Managed Settings Drawer
const heroTitleInput = document.getElementById("input-hero-title");
if (heroTitleInput) {
  heroTitleInput.value = state.settings.hero_title;
  heroTitleInput.addEventListener("input", (e) => {
    if (!state.loggedIn) {
      e.target.value = state.settings.hero_title;
      return;
    }
    state.settings.hero_title = e.target.value;
    scheduleSiteSettingsSave();
    clearHeroWordmarkTimers();
    renderStaticHeroWordmark(getConfiguredHeroTitle(), false);
  });
  heroTitleInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      if (state.loggedIn) initHeroWordmarkShuffle();
    }
  });
}
const replayHeroBtn = document.getElementById("btn-replay-hero");
if (replayHeroBtn) {
  replayHeroBtn.addEventListener("click", () => {
    initHeroWordmarkShuffle();
  });
}
const pinnedSearchInput = document.getElementById("input-pinned-search");
if (pinnedSearchInput) {
  pinnedSearchInput.addEventListener("input", (e) => {
    state.pinnedSearch = e.target.value;
    renderPinnedNodesDrawer();
  });
}
const clearPinnedBtn = document.getElementById("btn-clear-pinned");

if (clearPinnedBtn) {
  clearPinnedBtn.addEventListener("click", () => {
    if (!state.loggedIn || !state.settings.featured_nodes?.length) return;
    state.settings.featured_nodes = [];
    void saveSiteSettings({ featured_nodes: [] });
    renderPinnedNodesDrawer();
    renderNodes();
  });
}

let lastTerminatorMinute = -1;
function updateMapClockAndTerminator() {
  const now = Date.now();
  if (state.settings.show_map_clock) renderMapClock(now);
  const minBucket = Math.floor(now / 60000);
  if (
    lastTerminatorMinute !== -1 &&
    minBucket !== lastTerminatorMinute &&
    state.settings.show_world_map &&
    state.settings.show_solar_terminator
  ) {
    renderMapMarkers();
  }
  lastTerminatorMinute = minBucket;
}


function bilingual(zh, en) {
  return state.lang === 'zh-CN' ? zh : en;
}

function connectionMessage() {
  if (state.privateSite) return bilingual('登录后查看节点', 'Sign in to view nodes');
  if (state.connection === 'paused') return bilingual('实时刷新已暂停', 'Live refresh paused');
  if (state.connection === 'connecting') return bilingual('正在连接 Komari…', 'Connecting to Komari…');
  if (state.nodes.length) return bilingual('连接中断 · 显示上次数据', 'Connection lost · Showing last data');
  return bilingual('未连接到 Komari', 'Not connected to Komari');
}

function emptyNodesMessage() {
  if (state.loading || state.privateSite || (state.connection !== 'live' && !state.nodes.length)) return connectionMessage();
  return t('empty');
}

function setMapOverlapMode(mode) {
  state.mapOverlapMode = mode;
  closeMapTooltip();
}

function storePreferences(changes) {
  try {
    if (Object.hasOwn(changes, "appearance")) localStorage.setItem("appearance", changes.appearance);
    if (Object.hasOwn(changes, "lang")) localStorage.setItem("language", changes.lang);
    localStorage.setItem(preferencesKey, JSON.stringify({ ...readPreferences(), ...changes }));
  } catch {}
}

let saveTimer;
let settingsWrite = Promise.resolve();

function saveSiteSettings(changes) {
  settingsWrite = settingsWrite.then(async () => {
    if (!state.loggedIn) return false;
    const status = document.getElementById('settings-status');
    try {
      await saveThemeSettings(changes);
      status.textContent = '';
      return true;
    } catch {
      status.textContent = bilingual('未能保存主题配置', 'Theme settings could not be saved');
      return false;
    }
  });
  return settingsWrite;
}

function scheduleSiteSettingsSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveSiteSettings({ hero_title: state.settings.hero_title }), 450);
}

let dashboardVersion = 0;
let receivedSnapshot = false;

function loaderStageLabel(stage) {
  if (stage === 'telemetry') {
    return bilingual('正在同步实时遥测', 'Syncing live telemetry');
  }
  return bilingual('正在连接 Komari', 'Connecting to Komari');
}

function finishHomepageReveal() {
  void globalLoader.hide({
    onReveal: mode => initHeroWordmarkShuffle({ startLeadMs: mode === 'fast' ? 60 : mode === 'standard' ? 130 : 0 }),
  });
}

async function refreshDashboard() {
  const version = ++dashboardVersion;
  telemetryCtrl?.stop();
  telemetryCtrl = null;
  state.loading = true;
  state.loadingStage = 'connecting';
  state.connection = 'connecting';
  state.lastSyncAt = 0;
  state.nodes = [];
  pingNodeIds = new Set();
  receivedSnapshot = false;
  detailNodesReady = false;
  eventFeed.items = [];
  eventFeed.highCpuSet.clear();
  netTelemetry.frames.length = 0;
  closeDetailModal();
  globalLoader.show({ label: loaderStageLabel('connecting'), resetTimer: true });
  let dashboard;
  try {
    const request = loadDashboard();
    renderAll();
    dashboard = await request;
  } catch (error) {
    if (version !== dashboardVersion) return;
    state.loading = false;
    state.connection = 'disconnected';
    renderStaticHeroWordmark(getConfiguredHeroTitle(), false);
    globalLoader.hide();
    renderAll();
    throw error;
  }
  if (version !== dashboardVersion) return;
  const { nodes, settings, publicSettings, loggedIn } = dashboard;
  state.loggedIn = loggedIn;
  state.privateSite = Boolean(publicSettings.private_site && !loggedIn);
  state.settings = {
    ...defaultSiteSettings,
    hero_title: typeof settings.hero_title === 'string' ? settings.hero_title : defaultSiteSettings.hero_title,
    featured_nodes: readFeaturedNodes(settings.featured_nodes),
    site_notice: typeof settings.site_notice === 'string' ? settings.site_notice : defaultSiteSettings.site_notice,
    loading_effect: normalizeEffect(settings.loading_effect ?? 'drive'),
  };
  siteDisplayDefaults = readSiteDisplayDefaults(settings);
  siteMobileWordmarkDefault = readSiteMobileWordmarkDefault(settings);
  applyDisplayPreferences();
  featuredPingTaskOrder = readFeaturedPingTaskOrder(settings.featured_ping_tasks);
  cacheLoadingEffect(state.settings.loading_effect);
  globalLoader.setEffect(state.settings.loading_effect, { forceReset: false });
  heroTitleInput.value = state.settings.hero_title;
  renderStaticHeroWordmark(getConfiguredHeroTitle(), false);
  state.loading = !state.privateSite;
  if (state.privateSite) {
    globalLoader.hide();
  } else {
    state.loadingStage = 'telemetry';
    state.nodes = normalizeNodes(nodes, null, { loggedIn });
    detailNodesReady = true;
  }
  renderAll();
  if (state.privateSite) return loggedIn;
  syncDetailRoute();
  void loadPingNodeIds().then(ids => {
    if (version !== dashboardVersion) return;
    for (const id of ids) pingNodeIds.add(id);
    if (detailHistory && !detailHistory.hasPing && ids.has(detailHistory.uuid)) {
      detailHistory.hasPing = true;
      activeDetailModalHandlers?.syncChartHeader();
    }
  }, () => {});

  telemetryCtrl = watchTelemetry(snapshot => {
    const previous = state.nodes;
    state.nodes = normalizeNodes(nodes, snapshot, { loggedIn });
    const paused = normalizeRefreshInterval(state.settings.refresh_interval, DEFAULT_REFRESH_SECONDS) === 0;
    state.connection = paused ? 'paused' : 'live';
    state.loading = false;
    const isFirstSnapshot = !receivedSnapshot;
    const at = Date.now();
    state.lastSyncAt = at;
    const frame = { time: fmtClock(at), up: 0, down: 0, byNode: new Map() };
    for (const node of state.nodes) {
      if (!node.online) continue;
      const up = node.netOut;
      const down = node.netIn;
      frame.up += up;
      frame.down += down;
      if (node.hasTelemetry) frame.byNode.set(node.uuid, { up, down });
    }
    netTelemetry.frames.push(frame);
    if (netTelemetry.frames.length > 160) netTelemetry.frames.shift();
    updateEvents(isFirstSnapshot ? [] : previous, at);
    renderProbeStatus();
    renderSummary();
    renderGroups();
    renderNodes();
    renderMapMarkers();
    if (state.selectedNodeId) drawDetailNetSlatsCanvas();
    if (isFirstSnapshot) {
      receivedSnapshot = true;
      renderViewOptionsMenu();
      if (loggedIn && state.drawerOpen) renderPinnedNodesDrawer();
      if (state.selectedNodeId) renderDetailModal({ readoutsOnly: true });
      finishHomepageReveal();
    }
  }, status => {
    state.connection = status;
    if (status === 'disconnected' || status === 'stale') {
      state.loading = false;
      globalLoader.hide();
    }
    renderProbeStatus();
    renderEventFeed();
    if (!state.nodes.length) renderNodes();
  }, {
    intervalMs: normalizeRefreshInterval(state.settings.refresh_interval, DEFAULT_REFRESH_SECONDS) * 1000,
    pauseWhenHidden: true,
  });
  return loggedIn;
}

bindTooltips(document.getElementById('sg-tooltip'));
initWorldMapInteractions();
updateMapClockAndTerminator();
setInterval(() => { if (!document.hidden) updateMapClockAndTerminator(); }, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) updateMapClockAndTerminator(); });

if (import.meta.env.DEV && new URLSearchParams(window.location.search).has('loader')) {
  renderStaticHeroWordmark(getConfiguredHeroTitle(), false);
  renderAll();
  const ensurePreviewNode = () => {
    if (!state.nodes.length) {
      state.nodes = [{
        uuid: 'preview-node-1',
        name: 'Tokyo Edge · Preview',
        region: 'JP',
        flag: '🇯🇵',
        group: 'Asia',
        city: '东京',
        lng: 139.69,
        lat: 35.69,
        os: 'Debian 12',
        kernel: '6.1.0-amd64',
        virt: 'KVM',
        arch: 'x86_64',
        cpu_name: 'AMD EPYC 7763',
        cores: 4,
        physicalCores: 4,
        gpuName: '',
        public_remark: '',
        online: true,
        hasTelemetry: true,
        updatedAt: new Date().toISOString(),
        weight: 1,
        tags: ['Preview', 'Solid Glass'],
        price: '',
        billingAmount: '',
        billingCycleDays: 0,
        autoRenewal: false,
        expiredDate: '',
        expireDays: null,
        uptimeSec: 1_240_000,
        cpu: 24.6,
        ramUsed: 3.8,
        ramTotal: 8,
        diskUsed: 18.4,
        diskTotal: 80,
        swapUsed: 0,
        swapTotal: 0,
        swapUsedGB: 0,
        swapTotalGB: 0,
        netIn: 18.4,
        netOut: 42.7,
        trafficUsedTB: 0.42,
        trafficLimitTB: 2,
        totalUpGB: 431,
        totalDownGB: 367,
        load: 0.42,
        load5: 0.38,
        load15: 0.35,
        temp: 0,
        proc: 128,
        tcp: 64,
        udp: 12,
      }];
    }
    detailNodesReady = true;
    pingNodeIds.add(state.nodes[0].uuid);
    return state.nodes[0];
  };
  import('./loader-preview.js').then(({ mountLoaderPreview }) => {
    const hasDetailRoute = detailRoutePattern.test(location.pathname);
    mountLoaderPreview({
      globalLoader,
      getState: () => state,
      onAppearanceChange: (mode) => applyAppearanceChange(mode),
      onGlassChange: () => {
        state.settings.reduce_transparency = !state.settings.reduce_transparency;
        renderHeader();
      },
      onLangChange: () => {
        state.lang = state.lang === 'zh-CN' ? 'en' : 'zh-CN';
        renderAll();
      },
      onToggleLoggedIn: () => {
        state.loggedIn = !state.loggedIn;
        renderHeader();
      },
      onEffectChange: (effect) => {
        state.settings.loading_effect = effect;
        globalLoader.setEffect(effect);
        renderHeader();
      },
      onFinishHomepageReveal: finishHomepageReveal,
      onSetEmbeddedActive: (active) => {
        const paused = normalizeRefreshInterval(state.settings.refresh_interval, DEFAULT_REFRESH_SECONDS) === 0;
        state.connection = active ? 'connecting' : (paused ? 'paused' : 'live');
        state.loading = active;
        if (active) state.nodes = [];
        else state.lastSyncAt = Date.now();
        renderProbeStatus();
        renderSummary();
        renderEventFeed();
        renderNodes();
        renderMapMarkers();
      },
      onOpenDetailLoadingPreview: () => {
        const previewNode = ensurePreviewNode();
        clearTimeout(previewDetailTransitionTimer);
        const modalEl = document.getElementById("detail-modal");
        const reuseOpen = Boolean(modalEl?.open && activeDetailModalHandlers?.uuid === previewNode.uuid);
        const prevHistory = detailHistory;
        const prevTab = state.detailTab;
        const prevPingExpanded = state.detailPingExpanded;
        const prevPingFocus = state.detailPingFocus;
        state.detailPingFocus = -1;
        state.detailPingExpanded = false;
        detailHistory = {
          uuid: previewNode.uuid,
          hours: state.detailHours,
          load: undefined,
          ping: undefined,
          hasPing: Boolean((reuseOpen && prevHistory?.hasPing) || pingNodeIds.has(previewNode.uuid)),
          previewMode: 'static',
          controller: new AbortController(),
        };
        if (reuseOpen) {
          activeDetailModalHandlers.transitionToLoading(prevHistory, prevTab, prevPingExpanded, prevPingFocus);
        } else {
          cancelDetailChartTransition();
          openDetailRoute(previewNode.uuid);
        }
      },
      onOpenDetailTransitionPreview: () => {
        const previewNode = ensurePreviewNode();
        clearTimeout(previewDetailTransitionTimer);
        state.detailTab = 'load';
        state.detailPingFocus = -1;
        state.detailPingExpanded = false;
        cancelDetailChartTransition();
        detailHistory = { previewMode: 'transition' };
        openDetailRoute(previewNode.uuid);
      },
      getStageLabel: (stage) => {
        state.loadingStage = stage;
        return loaderStageLabel(stage);
      },
    });
    if (hasDetailRoute) {
      ensurePreviewNode();
      state.connection = 'live';
      state.loading = false;
      globalLoader.hide({ immediate: true });
      renderAll();
      syncDetailRoute();
    }
  });
} else {
  void refreshDashboard().catch(() => {});
}
