import type { LangCode, NormalizedNode } from './types';
import { bilingual } from './i18n';

export interface FormattedParts {
  value: string;
  unit: string;
  text: string;
}

export interface FormattedTrafficQuota {
  hasQuota: boolean;
  value: string;
  unlimitedLabel: string;
  percent: number | undefined;
}

const CITY_EN_MAP: Readonly<Record<string, string>> = {
  东京: 'Tokyo',
  香港: 'Hong Kong',
  新加坡: 'Singapore',
  首尔: 'Seoul',
  悉尼: 'Sydney',
  法兰克福: 'Frankfurt',
  阿姆斯特丹: 'Amsterdam',
  伦敦: 'London',
  洛杉矶: 'Los Angeles',
  圣何塞: 'San Jose',
  纽约: 'New York',
};

const capacityNumber = new Intl.NumberFormat('en', {
  maximumFractionDigits: 1,
  useGrouping: false,
});

export function formatUptime(seconds: number): string {
  if (!seconds) return '—';
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  return days > 0 ? `${days}d ${hours}h` : `${hours}h`;
}

export function formatCapacity(value: number): string {
  return capacityNumber.format(value);
}

export function formatRateParts(mebibytesPerSecond: number): FormattedParts {
  if (!Number.isFinite(mebibytesPerSecond) || mebibytesPerSecond <= 0) {
    return { value: '0', unit: 'B/s', text: '0 B/s' };
  }
  const bytesPerSecond = mebibytesPerSecond * 1024 * 1024;
  if (bytesPerSecond < 1024) return parts(String(Math.round(bytesPerSecond)), 'B/s');
  if (bytesPerSecond < 1024 * 1024) {
    const kilobytes = bytesPerSecond / 1024;
    return parts(kilobytes >= 100 ? kilobytes.toFixed(0) : kilobytes.toFixed(1), 'KB/s');
  }
  if (bytesPerSecond < 1024 * 1024 * 1024) {
    const megabytes = bytesPerSecond / (1024 * 1024);
    return parts(megabytes >= 100 ? megabytes.toFixed(0) : megabytes.toFixed(1), 'MB/s');
  }
  const gigabytes = bytesPerSecond / (1024 * 1024 * 1024);
  return parts(gigabytes >= 100 ? gigabytes.toFixed(0) : gigabytes.toFixed(2), 'GB/s');
}

export function formatRate(mebibytesPerSecond: number): string {
  return formatRateParts(mebibytesPerSecond).text;
}

export function formatTrafficPartsGB(gigabytes: number): FormattedParts {
  if (!Number.isFinite(gigabytes) || gigabytes <= 0) return parts('0', 'B');
  if (gigabytes < 1 / (1024 * 1024)) {
    return parts(String(Math.round(gigabytes * 1024 * 1024 * 1024)), 'B');
  }
  if (gigabytes < 1 / 1024) {
    const kilobytes = gigabytes * 1024 * 1024;
    return parts(kilobytes >= 100 ? kilobytes.toFixed(0) : kilobytes.toFixed(1), 'KB');
  }
  if (gigabytes < 1) {
    const megabytes = gigabytes * 1024;
    return parts(megabytes >= 100 ? megabytes.toFixed(0) : megabytes.toFixed(1), 'MB');
  }
  if (gigabytes < 1024) return parts(gigabytes >= 100 ? gigabytes.toFixed(0) : gigabytes.toFixed(1), 'GB');
  const terabytes = gigabytes / 1024;
  if (terabytes < 1024) return parts(terabytes >= 100 ? terabytes.toFixed(0) : terabytes.toFixed(2), 'TB');
  const petabytes = terabytes / 1024;
  return parts(petabytes >= 100 ? petabytes.toFixed(0) : petabytes.toFixed(2), 'PB');
}

export function formatTrafficGB(gigabytes: number): string {
  return formatTrafficPartsGB(gigabytes).text;
}

export function formatTrafficQuota(usedTB: number | undefined, limitTB: number, lang: LangCode): FormattedTrafficQuota {
  const safeUsedTB = Number.isFinite(usedTB) ? usedTB : undefined;
  const hasQuota = Number.isFinite(limitTB) && limitTB > 0;
  if (!hasQuota) {
    return {
      hasQuota: false,
      value: safeUsedTB === undefined ? '—' : formatTrafficGB(safeUsedTB * 1024),
      unlimitedLabel: bilingual(lang, '不限', 'Unlimited'),
      percent: 0,
    };
  }
  return {
    hasQuota: true,
    value: `${safeUsedTB?.toFixed(2) ?? '—'}/${limitTB}T`,
    unlimitedLabel: '',
    percent: safeUsedTB === undefined ? undefined : (safeUsedTB / limitTB) * 100,
  };
}

export function formatPriceLabel(price: unknown, lang: LangCode): string {
  const value = String(price || '');
  if (lang !== 'en') return value;
  if (value === '免费') return 'Free';
  return value.replace('/月', '/mo').replace('/年', '/yr').replace('/季', '/qtr');
}

export function formatCityName(city: string, lang: LangCode): string {
  return lang === 'en' ? (CITY_EN_MAP[city] ?? city) : city;
}

export function toneColor(percent: number): string {
  if (percent >= 88) return 'var(--sg-danger)';
  if (percent >= 70) return 'var(--sg-warn)';
  return 'var(--sg-ink-fill)';
}

export function nodeStatusColor(node: Pick<NormalizedNode, 'online' | 'cpu'>): string {
  if (!node.online) return 'var(--sg-danger)';
  if (node.cpu >= 88) return 'var(--sg-warn)';
  return 'var(--sg-success)';
}

export function formatRefreshBadge(seconds: number, lang: LangCode): string {
  return seconds === 0 ? bilingual(lang, '已暂停', 'Paused') : `${seconds}s`;
}

function parts(value: string, unit: string): FormattedParts {
  return { value, unit, text: `${value} ${unit}` };
}
