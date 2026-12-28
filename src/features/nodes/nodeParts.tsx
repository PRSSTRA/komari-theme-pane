import { formatPriceLabel, toneColor } from '../../core/format';
import { pinSaveFailure } from '../../core/featured-nodes';
import type { LangCode, NormalizedNode } from '../../core/types';

export function clampPercent(value: number): number {
  return Math.min(100, Math.max(0, Number.isFinite(value) ? value : 0));
}

export function ratioPercent(used: number, total: number): number {
  return total > 0 ? (used / total) * 100 : 0;
}

export function metricValueColor(online: boolean, percent: number): string {
  if (!online) return 'var(--sg-subtle-fg)';
  return percent >= 70 ? toneColor(percent) : 'var(--foreground)';
}

export function tempValueColor(temp: number): string {
  if (temp >= 85) return 'var(--sg-danger)';
  if (temp >= 75) return 'var(--sg-warn)';
  return 'var(--foreground)';
}

export function statusToneClass(node: Pick<NormalizedNode, 'online' | 'cpu'>): string {
  if (node.online !== true) return 'sg-meta-danger';
  if (node.cpu >= 88) return 'sg-meta-warn';
  return '';
}

export function hasBillingInfo(node: Pick<NormalizedNode, 'price' | 'billingAmount' | 'expireDays'>): boolean {
  return Boolean(node.price || node.billingAmount || node.expireDays !== null);
}

export function expireToneClass(days: number): string {
  if (days <= 3) return 'sg-expire-danger';
  if (days <= 7) return 'sg-expire-warn';
  return 'sg-expire-normal';
}

export function NodeBilling({
  node,
  lang,
  class: className = 'text-muted-foreground',
  pillExpire = false,
}: {
  node: NormalizedNode;
  lang: LangCode;
  class?: string;
  pillExpire?: boolean;
}) {
  const primary = node.price || node.billingAmount;
  const expireTone = node.expireDays !== null ? expireToneClass(node.expireDays) : '';
  return (
    <span class={`sg-billing-group inline-flex flex-wrap items-center gap-x-1.5 gap-y-1 ${className}`}>
      {primary && <span data-billing-price>{formatPriceLabel(primary, lang)}</span>}
      {node.billingAmount && node.billingAmount !== primary && (
        <span data-billing-amount>{formatPriceLabel(node.billingAmount, lang)}</span>
      )}
      {node.expireDays !== null && (
        <span
          data-expire-days
          class={pillExpire ? `sg-expire-pill rounded-sm ${expireTone}` : expireTone}
        >
          {node.expireDays}d
        </span>
      )}
    </span>
  );
}

export function PinSaveStatus({ lang, class: className }: { lang: LangCode; class?: string }) {
  return (
    <p role="status" aria-live="polite" class={className}>
      {pinSaveFailure.value === 'nodes'
        ? (lang === 'en' ? 'Pinned nodes could not be saved' : '未能保存置顶节点')
        : ''}
    </p>
  );
}
