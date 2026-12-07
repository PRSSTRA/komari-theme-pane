import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { appearance, lang, loggedIn, resolvedTheme, setAppearance, setLanguage, setLoggedIn, toggleModal } from '../../core/store';
import type { AppearanceMode } from '../../core/types';
import { Icon } from '../../ui/icons';
import { SegmentedTabs } from '../../ui/primitives';
import { TactileButton } from '../../ui/tactile';
import { ProbeStatusPopover } from './ProbeStatusPopover';

export interface NavbarProps {
  probe?: ComponentChildren;
  onLogout?: () => void | Promise<void>;
  onOpenManaged?: (invoker: HTMLButtonElement) => void;
  onOpenAuth?: (invoker: HTMLButtonElement) => void;
}

const themeOptions = [
  { value: 'dark', icon: <Icon name="moon" class="h-3.5 w-3.5" />, label: 'Dark' },
  { value: 'light', icon: <Icon name="sun" class="h-3.5 w-3.5" />, label: 'Light' },
  { value: 'system', icon: <Icon name="monitor" class="h-3.5 w-3.5" />, label: 'System' },
] as const;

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
  const logout = () => {
    if (onLogout) void onLogout();
    else setLoggedIn(false);
  };

  return (
    <header ref={headerRef} data-nav-compact="0" class="km-navbar relative z-30 flex w-full flex-nowrap items-center justify-between gap-2 px-5 pt-4 sm:px-7">
      {probe === undefined ? <ProbeStatusPopover /> : probe}
      <div ref={controlsRef} class="km-navbar-controls ml-auto flex flex-nowrap items-center justify-end gap-2 sm:gap-2.5">
        <SegmentedTabs<AppearanceMode>
          id="theme-tabs"
          role="tablist"
          ariaLabel={isZh ? '外观主题' : 'Appearance theme'}
          class="inline-flex h-9 shrink-0"
          options={themeOptions}
          selected={appearance.value}
          onSelect={setAppearance}
        />
        <TactileButton
          id="btn-theme-toggle"
          data-slot="button"
          data-variant="outline"
          data-tooltip={isZh ? '切换明暗主题' : 'Toggle light or dark theme'}
          aria-label={isZh ? '切换明暗主题' : 'Toggle light or dark theme'}
          class="sg-theme-compact-btn hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-transparent"
          onClick={toggleTheme}
        >
          <Icon name={resolvedTheme.value === 'dark' ? 'moon' : 'sun'} class="h-3.5 w-3.5" />
        </TactileButton>
        <TactileButton
          id="btn-lang"
          data-slot="button"
          data-variant="outline"
          data-tooltip="切换语言 / Switch language"
          aria-label="切换语言 / Switch language"
          class="inline-flex h-9 min-w-[38px] shrink-0 items-center justify-center rounded-lg border border-transparent px-3 text-xs font-medium"
          onClick={() => setLanguage(lang.value === 'zh-CN' ? 'en' : 'zh-CN')}
        >
          {isZh ? '中' : 'EN'}
        </TactileButton>
        <TactileButton
          id="btn-managed"
          data-slot="button"
          data-variant="outline"
          data-tooltip={isZh ? '主题配置' : 'Theme settings'}
          aria-label={isZh ? '主题配置' : 'Theme settings'}
          class="sg-desktop-only-nav sg-nav-icon-btn inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 text-xs font-medium"
          onClick={(event) => {
            if (onOpenManaged) onOpenManaged(event.currentTarget);
            else toggleModal('drawer');
          }}
        >
          <Icon name="sliders" class="h-3.5 w-3.5 shrink-0" />
          <span class="sg-nav-label">{isZh ? '主题配置' : 'Theme'}</span>
        </TactileButton>
        {!loggedIn.value ? (
          <TactileButton
            id="btn-auth"
            data-slot="button"
            data-variant="outline"
            aria-haspopup="dialog"
            data-tooltip={isZh ? '登录 Komari' : 'Sign in to Komari'}
            aria-label={isZh ? '登录 Komari' : 'Sign in to Komari'}
            class="sg-desktop-only-nav sg-nav-icon-btn inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 text-xs font-medium"
            onClick={(event) => {
              if (onOpenAuth) onOpenAuth(event.currentTarget);
              else toggleModal('auth');
            }}
          >
            <Icon name="log-in" class="h-3.5 w-3.5 shrink-0" />
            <span class="sg-nav-label">{isZh ? '登录' : 'Sign in'}</span>
          </TactileButton>
        ) : (
          <>
            <a
              id="btn-admin"
              href="/admin"
              data-slot="button"
              data-variant="outline"
              data-tooltip={isZh ? 'Komari 管理后台' : 'Komari Admin'}
              aria-label={isZh ? 'Komari 管理后台' : 'Komari Admin'}
              class="sg-desktop-only-nav sg-nav-icon-btn inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 text-xs font-medium"
            >
              <Icon name="settings" class="h-3.5 w-3.5 shrink-0" />
              <span class="sg-nav-label">{isZh ? '管理后台' : 'Admin'}</span>
            </a>
            <TactileButton
              id="btn-logout"
              data-slot="button"
              data-variant="outline"
              data-tooltip={isZh ? '退出登录' : 'Sign out'}
              aria-label={isZh ? '退出登录' : 'Sign out'}
              class="sg-desktop-only-nav sg-nav-icon-btn inline-flex h-9 shrink-0 items-center justify-center rounded-lg border border-transparent px-3 text-xs font-medium"
              onClick={logout}
            >
              {isZh ? '退出' : 'Sign out'}
            </TactileButton>
          </>
        )}
      </div>
    </header>
  );
}
