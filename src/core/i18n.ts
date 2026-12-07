import type { LangCode } from './types';

const TRANSLATIONS = {
  cardView: ['卡片', 'Cards'],
  tableView: ['列表', 'Table'],
  managedTitle: ['主题配置', 'Theme Settings'],
  onlyOnline: ['仅看在线', 'Online only'],
  all: ['全部', 'All'],
  mapTitle: ['全球节点分布', 'Global Topology'],
  mapKeyboardHelp: ['方向键切换标记，回车打开。', 'Arrow keys to browse markers, Enter to open.'],
  sortLabel: ['排序', 'Sort'],
  networkTitle: ['网络与流量', 'Network & Traffic'],
  eventsTitle: ['实时事件', 'Live Events'],
  eventsAll: ['全部', 'All'],
  eventsAlerts: ['异常', 'Alerts'],
  eventsHealthy: ['全部节点运行平稳 · 实时监听中', 'All nodes healthy · Listening'],
  eventsEmptyAlerts: ['当前无异常告警', 'No active alerts'],
  totalTraffic: ['累计', 'Total'],
  online: ['在线', 'Online'],
  highLoad: ['高载', 'High Load'],
  offline: ['离线', 'Offline'],
  pinned: ['置顶', 'Pinned'],
  quota: ['月流量', 'Quota'],
  loadTab: ['负载历史', 'Load History'],
  pingTab: ['Ping 延迟', 'Ping Latency'],
  empty: ['没有符合当前筛选条件的节点', 'No nodes match current filters'],
  sortWeight: ['默认', 'Default'],
  sortCpu: ['CPU 占用', 'CPU Usage'],
  sortRam: ['内存占用', 'RAM Usage'],
  sortNet: ['实时网速', 'Network Speed'],
  sortTraffic: ['累计流量', 'Total Traffic'],
} as const;

export type I18nKey = keyof typeof TRANSLATIONS;
type I18nDictionary = Readonly<{ [Key in I18nKey]: string }>;

function buildDictionary(index: 0 | 1): I18nDictionary {
  return Object.fromEntries(
    Object.entries(TRANSLATIONS).map(([key, values]) => [key, values[index]]),
  ) as I18nDictionary;
}

export const I18N: Readonly<Record<LangCode, I18nDictionary>> = {
  'zh-CN': buildDictionary(0),
  en: buildDictionary(1),
};

export function t(lang: LangCode, key: I18nKey, ...values: readonly (string | number)[]): string {
  return values.reduce<string>(
    (message, value, index) => message.replaceAll(`{${index}}`, String(value)),
    I18N[lang][key],
  );
}

export function bilingual(lang: LangCode, zh: string, en: string): string {
  return lang === 'zh-CN' ? zh : en;
}
