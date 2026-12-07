import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { appearance, lang, loggedIn, resolvedTheme, setAppearance, setLanguage, setLoggedIn, toggleModal } from '../../core/store';
import { Icon } from '../../ui/icons';
import { TactileButton } from '../../ui/tactile';
import { ProbeStatusPopover } from './ProbeStatusPopover';

export interface NavbarProps {
  probe?: ComponentChildren;
  onLogout?: () => void | Promise<void>;
  onOpenManaged?: (invoker: HTMLButtonElement) => void;
  onOpenAuth?: (invoker: HTMLButtonElement) => void;
}

const themeOptions = [
  { value: 'dark', icon: 'moon', zh: '暗黑模式', en: 'Dark mode' },
  { value: 'light', icon: 'sun', zh: '明亮模式', en: 'Light mode' },
  { value: 'system', icon: 'monitor', zh: '跟随系统', en: 'System theme' },
] as const;

const navButton = 'rounded-lg cursor-pointer border border-transparent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)';
const labeledNavButton = `sg-desktop-only-nav sg-nav-icon-btn ${navButton} h-9 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap px-3 text-xs font-medium`;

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
      let chosen = 3;
      for (const level of [0, 1, 2, 3]) {
        header.dataset.navCompact = String(level);
        const controlsRect = controls.getBoundingClientRect();
        const probe = header.querySelector<HTMLElement>('#probe-status-root');
        const clearsProbe = !probe || probe.hidden || probe.offsetWidth === 0
          || probe.getBoundingClientRect().right + 6 <= controlsRect.left;
        if (header.scrollWidth <= header.clientWidth + 1
          && controls.scrollWidth <= controls.clientWidth + 1
          && controlsRect.right <= innerRight + 0.5
          && clearsProbe) {
          chosen = level;
          break;
        }
      }
      header.dataset.navCompact = String(chosen);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(fit);
    };
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    observer?.observe(header);
    observer?.observe(controls);
    const probe = header.querySelector<HTMLElement>('#probe-status-root');
    if (probe) observer?.observe(probe);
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

export function Navbar({ probe, onLogout, onOpenManaged, onOpenAuth }: NavbarProps) {
  const { headerRef, controlsRef } = useNavbarFitter();
  const isZh = lang.value === 'zh-CN';
  const toggleTheme = () => setAppearance(resolvedTheme.value === 'dark' ? 'light' : 'dark');
  const isDark = resolvedTheme.value === 'dark';
  const themeToggleLabel = isDark ? (isZh ? '切换到明亮模式' : 'Switch to light mode')
    : (isZh ? '切换到暗黑模式' : 'Switch to dark mode');
  const managedLabel = isZh ? '主题配置' : 'Theme settings';
  const authLabel = isZh ? '登录 Komari' : 'Sign in to Komari';
  const adminLabel = isZh ? 'Komari 管理后台' : 'Komari Admin';
  const logout = () => {
    if (onLogout) void onLogout();
    else setLoggedIn(false);
  };

  return (
    <header ref={headerRef} data-nav-compact="0" class="km-navbar relative z-30 flex w-full flex-nowrap items-center justify-between gap-2 px-5 pt-4 sm:px-7">
      {probe === undefined ? <ProbeStatusPopover /> : probe}
      <div ref={controlsRef} class="km-navbar-controls ml-auto flex flex-nowrap items-center justify-end gap-2 sm:gap-2.5">
        <div id="theme-tabs" data-slot="tabs-list" data-variant="default" role="tablist"
          aria-label={isZh ? '外观主题' : 'Appearance theme'}
          class="inline-flex h-9 shrink-0 items-center gap-0.5 rounded-lg bg-muted p-[3px]">
          {themeOptions.map(({ value, icon, zh, en }) => {
            const label = isZh ? zh : en;
            const selected = appearance.value === value;
            return <button key={value} type="button" role="tab" data-slot="tabs-trigger" data-appearance={value}
              data-active={String(selected)} aria-selected={selected} aria-label={label} title={label} data-tooltip={label}
              class="inline-flex h-full cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-transparent font-medium whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground data-[active=true]:text-foreground focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line) px-2.5 text-xs"
              onClick={() => setAppearance(value)}>
              <Icon name={icon} class="h-3.5 w-3.5" />
            </button>;
          })}
        </div>
        <TactileButton
          id="btn-theme-toggle"
          data-slot="button"
          data-variant="outline"
          data-tooltip={themeToggleLabel}
          title={themeToggleLabel}
          aria-label={themeToggleLabel}
          class={`sg-theme-compact-btn ${navButton} hidden h-9 w-9 shrink-0 items-center justify-center`}
          onClick={toggleTheme}
        >
          <Icon id="theme-toggle-icon-dark" name="moon" class={`h-3.5 w-3.5 ${isDark ? '' : 'hidden'}`} />
          <Icon id="theme-toggle-icon-light" name="sun" class={`h-3.5 w-3.5 ${isDark ? 'hidden' : ''}`} />
        </TactileButton>
        <TactileButton
          id="btn-lang"
          data-slot="button"
          data-variant="outline"
          data-tooltip="切换语言 / Switch Language"
          title="切换语言 / Switch Language"
          aria-label="切换语言 / Switch Language"
          class={`${navButton} inline-flex h-9 min-w-[38px] shrink-0 items-center justify-center whitespace-nowrap px-3 text-xs font-medium`}
          onClick={() => setLanguage(lang.value === 'zh-CN' ? 'en' : 'zh-CN')}
        >
          {isZh ? '中' : 'EN'}
        </TactileButton>
        <button
          type="button"
          id="btn-managed"
          data-slot="button"
          data-variant="outline"
          data-tooltip={managedLabel}
          title={managedLabel}
          aria-label={managedLabel}
          class={`${labeledNavButton} inline-flex`}
          onClick={(event) => {
            if (onOpenManaged) onOpenManaged(event.currentTarget);
            else toggleModal('drawer');
          }}
        >
          <Icon name="sliders" class="h-3.5 w-3.5 shrink-0" />
          <span id="btn-managed-label" class="sg-nav-label">{isZh ? '主题配置' : 'Theme'}</span>
        </button>
        <button
          id="btn-auth"
          type="button"
          hidden={loggedIn.value}
          data-slot="button"
          data-variant="outline"
          aria-haspopup="dialog"
          aria-controls="auth-modal"
          title={authLabel}
          data-tooltip={authLabel}
          aria-label={authLabel}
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
          id="btn-admin"
          href="/admin"
          hidden={!loggedIn.value}
          data-slot="button"
          data-variant="outline"
          title={adminLabel}
          data-tooltip={adminLabel}
          aria-label={adminLabel}
          class={`${labeledNavButton} ${loggedIn.value ? 'inline-flex' : 'hidden'}`}
        >
          <Icon name="settings" class="h-3.5 w-3.5 shrink-0" />
          <span id="btn-admin-label" class="sg-nav-label">{isZh ? '管理后台' : 'Admin'}</span>
        </a>
        {loggedIn.value && <TactileButton
          id="btn-logout"
          data-slot="button"
          data-variant="outline"
          data-tooltip={isZh ? '退出登录' : 'Sign out'}
          aria-label={isZh ? '退出登录' : 'Sign out'}
          class={`${labeledNavButton} inline-flex`}
          onClick={logout}
        >
          {isZh ? '退出' : 'Sign out'}
        </TactileButton>}
      </div>
    </header>
  );
}
