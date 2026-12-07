import type { ComponentChildren } from 'preact';
import type { MobileTab } from '../../core/types';
import { Icon, type IconName } from '../../ui/icons';
import { vibrateTap } from '../../ui/tactile';
import type { MobileOverviewMode } from './mobileShell';

export interface MobileDockLabels {
  home: string;
  nodes: string;
  overview: string;
  managed: string;
  auth: string;
  admin: string;
}

export interface MobileDockProps {
  tab: MobileTab;
  overviewMode: MobileOverviewMode;
  hasHero?: boolean;
  onTabChange: (tab: MobileTab) => void;
  onOpenManaged?: (invoker?: HTMLElement | null) => void;
  onOpenAuth?: (invoker?: HTMLElement | null) => void;
  loggedIn?: boolean;
  adminHref?: string;
  labels?: Partial<MobileDockLabels>;
  ariaLabel?: string;
  class?: string;
}

const DEFAULT_LABELS: MobileDockLabels = {
  home: '主页',
  nodes: '节点',
  overview: '概览',
  managed: '配置',
  auth: '登录',
  admin: '后台',
};

interface DockButtonProps {
  id: string;
  icon: IconName;
  label: string;
  active?: boolean;
  hidden?: boolean;
  tab?: MobileTab;
  controls?: string;
  onClick: (invoker: HTMLButtonElement) => void;
}

function DockButton({
  id,
  icon,
  label,
  active = false,
  hidden = false,
  tab,
  controls,
  onClick,
}: DockButtonProps) {
  return (
    <button
      id={id}
      type="button"
      hidden={hidden}
      class="sg-dock-item"
      data-dock-tab={tab}
      data-active={active ? 'true' : undefined}
      aria-current={active ? 'page' : undefined}
      aria-haspopup={controls ? 'dialog' : undefined}
      aria-controls={controls}
      onPointerUp={(event) => {
        if (event.pointerType === 'touch') vibrateTap();
      }}
      onClick={(event) => onClick(event.currentTarget)}
    >
      <Icon name={icon} class="h-4 w-4 shrink-0" />
      <span class="sg-dock-label">{label}</span>
    </button>
  );
}

function DockLink({ id, href, icon, children }: {
  id: string;
  href: string;
  icon: IconName;
  children: ComponentChildren;
}) {
  return (
    <a id={id} class="sg-dock-item" href={href} data-tactile-row>
      <Icon name={icon} class="h-4 w-4 shrink-0" />
      <span class="sg-dock-label">{children}</span>
    </a>
  );
}

export function MobileDock({
  tab,
  overviewMode,
  hasHero = true,
  onTabChange,
  onOpenManaged,
  onOpenAuth,
  loggedIn = false,
  adminHref = '/admin',
  labels: labelOverrides,
  ariaLabel = '移动导航',
  class: className,
}: MobileDockProps) {
  const labels = { ...DEFAULT_LABELS, ...labelOverrides };
  const activeTab: MobileTab = overviewMode === 'inline' || !hasHero ? 'nodes' : tab;
  const selectTab = (next: MobileTab): void => {
    if (next !== activeTab || overviewMode === 'inline') {
      const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
    onTabChange(next);
  };
  return (
    <nav
      id="mobile-dock"
      aria-label={ariaLabel}
      class={`sg-mobile-dock${className ? ` ${className}` : ''}`}
      data-dock-hidden="false"
    >
      <div class="sg-mobile-dock-surface">
        <DockButton
          id="dock-tab-nodes"
          icon={overviewMode === 'inline' ? 'home' : 'servers'}
          label={overviewMode === 'inline' ? labels.home : labels.nodes}
          tab="nodes"
          active={activeTab === 'nodes'}
          onClick={() => selectTab('nodes')}
        />
        <DockButton
          id="dock-tab-overview"
          icon="dashboard"
          label={labels.overview}
          tab="overview"
          hidden={overviewMode === 'inline' || !hasHero}
          active={activeTab === 'overview'}
          onClick={() => selectTab('overview')}
        />
        {onOpenManaged && (
          <DockButton
            id="dock-btn-managed"
            icon="sliders"
            label={labels.managed}
            controls="managed-drawer"
            onClick={onOpenManaged}
          />
        )}
        {!loggedIn && onOpenAuth && (
          <DockButton
            id="dock-btn-auth"
            icon="log-in"
            label={labels.auth}
            controls="auth-modal"
            onClick={onOpenAuth}
          />
        )}
        {loggedIn && <DockLink id="dock-btn-admin" href={adminHref} icon="settings">{labels.admin}</DockLink>}
      </div>
    </nav>
  );
}
