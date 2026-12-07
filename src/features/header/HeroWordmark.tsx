import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { effectiveSettings, lang, nodes, siteSettings } from '../../core/store';

export const HERO_REPLAY_EVENT = 'komari:replay-hero';
const SCRAMBLE = 'qertyuiopasdfhjklzxcvbn';
const DURATION_MS = 780;

export interface HeroWordmarkProps {
  title?: string;
  offlineCount?: number;
  show?: boolean;
  replayToken?: string | number;
  eventTarget?: Window;
}

interface AnimationHandles {
  raf: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  run: number;
}

function glyph(char: string, alert = false): HTMLElement {
  const cell = document.createElement('span');
  if (char === ' ') {
    cell.className = 'sg-shuffle-space';
    cell.textContent = '\u00a0';
    return cell;
  }
  cell.className = 'sg-shuffle-cell';
  const track = document.createElement('span');
  track.className = 'sg-shuffle-track';
  const value = document.createElement('span');
  value.className = `sg-shuffle-glyph ${alert ? 'sg-hero-wordmark-alert' : 'sg-hero-wordmark-ink'}`;
  value.textContent = char;
  track.appendChild(value);
  cell.appendChild(track);
  return cell;
}

function renderStatic(container: HTMLElement, text: string, alert = false): void {
  container.replaceChildren(...Array.from(text, (char) => glyph(char, alert)));
  container.setAttribute('aria-label', text);
}

function createBlurFilters(defs: SVGDefsElement, run: number): void {
  const namespace = 'http://www.w3.org/2000/svg';
  defs.replaceChildren();
  for (let step = 1; step <= 5; step++) {
    const filter = document.createElementNS(namespace, 'filter');
    filter.id = `sg-shuffle-blur-${run}-${step}`;
    filter.setAttribute('x', '-20%');
    filter.setAttribute('y', '-80%');
    filter.setAttribute('width', '140%');
    filter.setAttribute('height', '260%');
    const blur = document.createElementNS(namespace, 'feGaussianBlur');
    blur.setAttribute('stdDeviation', `0 ${(step * 0.85).toFixed(2)}`);
    filter.appendChild(blur);
    defs.appendChild(filter);
  }
}

function animateWordmark(
  container: HTMLElement,
  defs: SVGDefsElement,
  text: string,
  handles: AnimationHandles,
  fromText?: string,
): void {
  const run = handles.run;
  createBlurFilters(defs, run);
  renderStatic(container, text);
  const tracks = Array.from(container.querySelectorAll<HTMLElement>('.sg-shuffle-track'));
  const sourceGlyphs = fromText ? Array.from(fromText).filter((char) => char !== ' ') : [];
  const pairCount = Math.min(sourceGlyphs.length, tracks.length);
  const sourceStart = Math.floor((sourceGlyphs.length - pairCount) / 2);
  const targetStart = Math.floor((tracks.length - pairCount) / 2);
  tracks.forEach((track, index) => {
    const target = track.firstElementChild?.textContent ?? '';
    for (let echoIndex = 0; echoIndex < 2; echoIndex++) {
      const echo = document.createElement('span');
      echo.className = 'sg-shuffle-echo';
      const scrambled = document.createElement('span');
      const sourceIndex = index - targetStart + sourceStart;
      const source = echoIndex === 1 && sourceIndex >= sourceStart && sourceIndex < sourceStart + pairCount
        ? sourceGlyphs[sourceIndex]
        : undefined;
      scrambled.className = `sg-shuffle-glyph ${source ? 'sg-hero-wordmark-alert' : 'sg-hero-wordmark-ink'}`;
      if (source) {
        scrambled.textContent = source;
      } else {
        const scrambleIndex = (index * 7 + echoIndex * 11 + run) % SCRAMBLE.length;
        const scrambledChar = SCRAMBLE.charAt(scrambleIndex);
        scrambled.textContent = scrambledChar === target ? 'x' : scrambledChar;
      }
      echo.appendChild(scrambled);
      echo.style.top = `${-(echoIndex + 1) * 58}px`;
      track.insertBefore(echo, track.firstChild);
    }
    track.style.translate = '0px 116px';
  });
  container.setAttribute('aria-label', fromText ?? text);
  const startedAt = performance.now();
  const tick = (now: number) => {
    if (handles.run !== run) return;
    let active = false;
    tracks.forEach((track, index) => {
      const delay = Math.min(260, index * 18);
      const elapsed = Math.max(0, now - startedAt - delay);
      const progress = Math.min(1, elapsed / DURATION_MS);
      const eased = 1 - (1 - progress) ** 5;
      const offset = 116 * (1 - eased);
      track.style.translate = offset < 0.02 ? '0px' : `0px ${offset.toFixed(2)}px`;
      const blur = progress >= 0.55 ? 0 : Math.max(1, Math.ceil((1 - progress) * 5));
      track.style.filter = blur ? `url(#sg-shuffle-blur-${run}-${blur})` : '';
      if (progress < 1) active = true;
    });
    if (active) {
      handles.raf = requestAnimationFrame(tick);
      return;
    }
    handles.raf = 0;
    container.setAttribute('aria-label', text);
    tracks.forEach((track) => {
      track.style.translate = '0px';
      track.style.filter = '';
      track.querySelectorAll('.sg-shuffle-echo').forEach((echo) => echo.remove());
    });
    defs.replaceChildren();
  };
  handles.raf = requestAnimationFrame(tick);
}

export function HeroWordmark({
  title,
  offlineCount,
  show,
  replayToken,
  eventTarget,
}: HeroWordmarkProps) {
  const wordmarkRef = useRef<HTMLHeadingElement>(null);
  const defsRef = useRef<SVGDefsElement>(null);
  const handles = useRef<AnimationHandles>({ raf: 0, timer: undefined, run: 0 });
  const [localReplay, setLocalReplay] = useState(0);
  const target = title?.trim() || siteSettings.value.hero_title.trim() || 'Komari Pane';
  const offline = offlineCount ?? nodes.value.filter((node) => node.online === false).length;
  const visible = show ?? effectiveSettings.value.show_hero_wordmark;
  const alert = lang.value === 'en'
    ? `${offline} ${offline === 1 ? 'Node' : 'Nodes'} Offline`
    : `${offline}个节点离线`;

  useEffect(() => {
    const targetWindow = eventTarget ?? window;
    const replay = () => setLocalReplay((value) => value + 1);
    targetWindow.addEventListener(HERO_REPLAY_EVENT, replay);
    return () => targetWindow.removeEventListener(HERO_REPLAY_EVENT, replay);
  }, [eventTarget]);

  useEffect(() => {
    const container = wordmarkRef.current;
    const defs = defsRef.current;
    if (!container || !defs) return;
    const control = handles.current;
    control.run += 1;
    const run = control.run;
    if (control.raf) cancelAnimationFrame(control.raf);
    if (control.timer) clearTimeout(control.timer);
    control.raf = 0;
    control.timer = undefined;
    defs.replaceChildren();

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    if (!visible) {
      renderStatic(container, target);
    } else if (offline > 0) {
      renderStatic(container, alert, true);
      control.timer = setTimeout(() => {
        control.timer = undefined;
        if (control.run !== run) return;
        if (reduced) renderStatic(container, target);
        else animateWordmark(container, defs, target, control, alert);
      }, 2_000);
    } else if (reduced) {
      renderStatic(container, target);
    } else {
      animateWordmark(container, defs, target, control);
    }

    return () => {
      control.run += 1;
      if (control.raf) cancelAnimationFrame(control.raf);
      if (control.timer) clearTimeout(control.timer);
      control.raf = 0;
      control.timer = undefined;
      defs.replaceChildren();
    };
  }, [alert, localReplay, offline, replayToken, target, visible]);

  const replay = () => setLocalReplay((value) => value + 1);
  const keyReplay: JSX.KeyboardEventHandler<HTMLHeadingElement> = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      replay();
    }
  };

  if (!visible) return null;
  return (
    <div id="hero-wordmark-wrap" data-overlap="true" class="relative z-0 select-none text-center">
      <svg class="pointer-events-none absolute h-0 w-0 overflow-hidden" aria-hidden="true">
        <defs ref={defsRef} />
      </svg>
      <h1
        id="hero-wordmark"
        ref={wordmarkRef}
        class="sg-hero-wordmark mx-auto cursor-pointer"
        role="button"
        tabIndex={0}
        data-tooltip={lang.value === 'zh-CN' ? '重播顶部标语动画' : 'Replay wordmark animation'}
        onClick={replay}
        onKeyDown={keyReplay}
      >
        {target}
      </h1>
    </div>
  );
}
