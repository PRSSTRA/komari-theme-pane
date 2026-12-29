import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  appearance, effectiveSettings, lang, loggedIn, resolvedTheme,
  setAppearance, setLanguage, toggleModal,
} from '../../core/store';
import { Icon } from '../../ui/icons';
import { TactileButton } from '../../ui/tactile';
import { ProbeStatusPopover } from './ProbeStatusPopover';

export interface NavbarProps {
  probe?: ComponentChildren;
  onOpenManaged?: (invoker: HTMLButtonElement) => void;
  onOpenAuth?: (invoker: HTMLButtonElement) => void;
  onSelectNode?: (nodeId: string, invoker?: HTMLElement | null) => void;
}

const themeOptions = [
  { value: 'dark', icon: 'moon', zh: '暗黑模式', en: 'Dark mode' },
  { value: 'light', icon: 'sun', zh: '明亮模式', en: 'Light mode' },
  { value: 'system', icon: 'monitor', zh: '跟随系统', en: 'System theme' },
] as const;

const navButton = 'rounded-lg cursor-pointer border border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';
const labeledNavButton = `sg-desktop-only-nav sg-nav-icon-btn ${navButton} h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap px-3 text-xs font-medium`;

/**
 * Cumulative collapse steps, cheapest first: 1 button labels, 2 theme tabs, 3 probe details,
 * 4 clock below the title, 5 tight controls, 6 minimum. The brand cannot shrink before step 6,
 * so the controls always give way to the title and clock.
 */
const COMPACT_LEVELS = ['0', '1', '1 2', '1 2 3', '1 2 3 4', '1 2 3 4 5', '1 2 3 4 5 6'] as const;

function useNavbarFitter() {
  const headerRef = useRef<HTMLElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const header = headerRef.current;
    const controls = controlsRef.current;
    if (!header || !controls) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      if (header.clientWidth <= 0) return;
      const headerRect = header.getBoundingClientRect();
      const paddingRight = Number.parseFloat(getComputedStyle(header).paddingRight) || 0;
      const innerRight = headerRect.right - paddingRight;
      for (const level of COMPACT_LEVELS) {
        header.dataset.navCompact = level;
        const controlsRect = controls.getBoundingClientRect();
        const brand = header.querySelector<HTMLElement>('#navbar-brand');
        const clearsBrand = !brand || brand.hidden || brand.offsetWidth === 0
          || brand.getBoundingClientRect().right + 8 <= controlsRect.left;
        if (header.scrollWidth <= header.clientWidth + 1
          && controls.scrollWidth <= controls.clientWidth + 1
          && controlsRect.right <= innerRight + 0.5
          && clearsBrand) break;
      }
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(fit);
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(header);
    observer?.observe(controls);
    const brand = header.querySelector<HTMLElement>('#navbar-brand');
    if (brand) observer?.observe(brand);
    window.addEventListener('resize', schedule);
    schedule();
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return { headerRef, controlsRef };
}

function NavbarBrand() {
  const settings = effectiveSettings.value;
  const showWordmark = settings.show_hero_wordmark;
  const showClock = settings.show_map_clock;
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!showClock) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [showClock]);

  const title = settings.hero_title.trim() || 'Komari Pane';
  const clock = new Date(nowMs);
  const off = -clock.getTimezoneOffset();
  const rem = Math.abs(off) % 60;
  const offsetLabel = off === 0 ? 'UTC'
    : `UTC${off < 0 ? '-' : '+'}${Math.floor(Math.abs(off) / 60)}${rem ? `:${String(rem).padStart(2, '0')}` : ''}`;
  const timeLabel = [clock.getHours(), clock.getMinutes(), clock.getSeconds()]
    .map((value) => String(value).padStart(2, '0')).join(':');

  return (
    <div id="navbar-brand" class="sg-brand-group" hidden={!showWordmark && !showClock}>
      {showWordmark && <h1 id="hero-wordmark" class="sg-brand-wordmark">{title}</h1>}
      {showClock && (
        <span id="map-clock" class="sg-brand-clock tabular-num">
          <span id="map-clock-offset">{offsetLabel}</span>{' '}
          <span id="map-clock-time">{timeLabel}</span>
        </span>
      )}
    </div>
  );
}

export function Navbar({ probe, onOpenManaged, onOpenAuth, onSelectNode }: NavbarProps) {
  const { headerRef, controlsRef } = useNavbarFitter();
  const isZh = lang.value === 'zh-CN';
  const toggleTheme = () => setAppearance(resolvedTheme.value === 'dark' ? 'light' : 'dark');
  const isDark = resolvedTheme.value === 'dark';
  const themeToggleLabel = isDark ? (isZh ? '切换到明亮模式' : 'Switch to light mode')
    : (isZh ? '切换到暗黑模式' : 'Switch to dark mode');
  const managedLabel = isZh ? '主题配置' : 'Theme settings';
  const authLabel = isZh ? '登录 Komari' : 'Sign in to Komari';
  const adminLabel = isZh ? 'Komari 管理后台' : 'Komari Admin';

  return (
    <header ref={headerRef} data-nav-compact="0" class="km-navbar relative z-30 flex w-full flex-nowrap items-center justify-between gap-3 px-4 pt-4 sm:px-6">
      <NavbarBrand />
      <div ref={controlsRef} class="km-navbar-controls ml-auto flex flex-nowrap items-center justify-end gap-2">
        {probe === undefined ? <ProbeStatusPopover onSelectNode={onSelectNode} /> : probe}
        <div id="theme-tabs" data-slot="tabs-list" data-variant="default" role="tablist"
          aria-label={isZh ? '外观主题' : 'Appearance theme'}
          class="sg-nav-group-start inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-muted p-1">
          {themeOptions.map(({ value, icon, zh, en }) => {
            const label = isZh ? zh : en;
            const selected = appearance.value === value;
            return <button key={value} type="button" role="tab" data-slot="tabs-trigger" data-appearance={value}
              data-active={String(selected)} aria-selected={selected} aria-label={label} title={label} data-tooltip={label}
              class="inline-flex h-full cursor-pointer items-center justify-center gap-2 rounded-sm border border-transparent font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) px-2 text-xs"
              onClick={() => setAppearance(value)}>
              <Icon name={icon} class="h-3.5 w-3.5" />
            </button>;
          })}
        </div>
        <TactileButton
          id="btn-theme-toggle" tactile="tap" data-slot="button" data-variant="outline"
          data-tooltip={themeToggleLabel} title={themeToggleLabel} aria-label={themeToggleLabel}
          class={`sg-theme-compact-btn ${navButton} hidden h-9 w-9 shrink-0 items-center justify-center`}
          onClick={toggleTheme}
        >
          <Icon id="theme-toggle-icon-dark" name="moon" class={`h-3.5 w-3.5 ${isDark ? '' : 'hidden'}`} />
          <Icon id="theme-toggle-icon-light" name="sun" class={`h-3.5 w-3.5 ${isDark ? 'hidden' : ''}`} />
        </TactileButton>
        <TactileButton
          id="btn-lang" tactile="tap" data-slot="button" data-variant="outline"
          data-tooltip="切换语言 / Switch Language" title="切换语言 / Switch Language"
          aria-label="切换语言 / Switch Language"
          class={`${navButton} inline-flex h-9 min-w-9 shrink-0 items-center justify-center whitespace-nowrap px-2 text-xs font-medium`}
          onClick={() => setLanguage(lang.value === 'zh-CN' ? 'en' : 'zh-CN')}
        >
          {isZh ? '中' : 'EN'}
        </TactileButton>
        <button
          type="button" id="btn-managed" data-slot="button" data-variant="outline"
          data-tooltip={managedLabel} title={managedLabel} aria-label={managedLabel}
          class={`sg-nav-group-start ${labeledNavButton} inline-flex`}
          onClick={(event) => {
            if (onOpenManaged) onOpenManaged(event.currentTarget);
            else toggleModal('drawer');
          }}
        >
          <Icon name="sliders" class="h-3.5 w-3.5 shrink-0" />
          <span id="btn-managed-label" class="sg-nav-label">{isZh ? '主题配置' : 'Theme'}</span>
        </button>
        <button
          id="btn-auth" type="button" hidden={loggedIn.value} data-slot="button" data-variant="outline"
          aria-haspopup="dialog" aria-controls="auth-modal"
          title={authLabel} data-tooltip={authLabel} aria-label={authLabel}
          class={`${labeledNavButton} ${loggedIn.value ? 'hidden' : 'inline-flex'}`}
          onClick={(event) => {
            if (onOpenAuth) onOpenAuth(event.currentTarget);
            else toggleModal('auth');
          }}
        >
          <Icon name="log-in" class="h-3.5 w-3.5 shrink-0" />
          <span id="btn-auth-label" class="sg-nav-label">{isZh ? '登录' : 'Sign in'}</span>
        </button>
        <a
          id="btn-admin" href="/admin" hidden={!loggedIn.value} data-slot="button" data-variant="outline"
          title={adminLabel} data-tooltip={adminLabel} aria-label={adminLabel}
          class={`${labeledNavButton} ${loggedIn.value ? 'inline-flex' : 'hidden'}`}
        >
          <Icon name="settings" class="h-3.5 w-3.5 shrink-0" />
          <span id="btn-admin-label" class="sg-nav-label">{isZh ? '管理后台' : 'Admin'}</span>
        </a>
      </div>
    </header>
  );
}
