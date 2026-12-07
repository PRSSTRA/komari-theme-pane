import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { effectiveSettings, lang, nodes, siteSettings } from '../../core/store';
import { createHeroShuffle } from './heroShuffle';

export const HERO_REPLAY_EVENT = 'komari:replay-hero';

type HeroShuffle = { show(text: string): void; replay(to: string, from?: string, lead?: number): void; dispose(): void };

export interface HeroWordmarkProps {
  title?: string;
  offlineCount?: number;
  show?: boolean;
  overlap?: boolean;
  replayToken?: string | number;
  eventTarget?: Window;
  deferEntrance?: boolean;
  reveal?: { readonly leadMs: number };
}


export function HeroWordmark({
  title,
  offlineCount,
  show,
  overlap = true,
  replayToken,
  eventTarget,
  deferEntrance = false,
  reveal,
}: HeroWordmarkProps) {
  const wordmarkRef = useRef<HTMLHeadingElement>(null);
  const defsRef = useRef<SVGDefsElement>(null);
  const shuffleRef = useRef<HeroShuffle>();
  const previous = useRef<{ visible: boolean; target: string; reveal?: HeroWordmarkProps['reveal']; token?: HeroWordmarkProps['replayToken'] }>();
  const target = title?.trim() || siteSettings.value.hero_title.trim() || 'Komari Pane';
  const offline = offlineCount ?? nodes.value.filter((node) => node.online === false).length;
  const visible = show ?? effectiveSettings.value.show_hero_wordmark;
  const alert = lang.value === 'en'
    ? `${offline} ${offline === 1 ? 'Node' : 'Nodes'} Offline`
    : `${offline}个节点离线`;

  const replay = () => {
    if (visible) shuffleRef.current?.replay(target, offline > 0 ? alert : '');
  };
  const currentReplay = useRef(replay);
  currentReplay.current = replay;

  useLayoutEffect(() => {
    const wordmark = wordmarkRef.current;
    const defs = defsRef.current;
    if (!wordmark || !defs) return;
    const shuffle = createHeroShuffle(wordmark, defs);
    shuffleRef.current = shuffle;
    return () => { shuffle.dispose(); shuffleRef.current = undefined; };
  }, []);

  useLayoutEffect(() => {
    const last = previous.current;
    previous.current = { visible, target, reveal, token: replayToken };
    const start = visible && (last
      ? reveal !== last.reveal && reveal !== undefined || !last.visible || replayToken !== last.token
      : !deferEntrance || reveal !== undefined);
    if (start) shuffleRef.current?.replay(target, offline > 0 ? alert : '', reveal !== last?.reveal ? reveal?.leadMs : 0);
    else if (!visible || !last || last.target !== target) shuffleRef.current?.show(target);
  }, [alert, deferEntrance, offline, replayToken, target, reveal, visible]);

  useEffect(() => {
    const targetWindow = eventTarget ?? window;
    const run = () => currentReplay.current();
    targetWindow.addEventListener(HERO_REPLAY_EVENT, run);
    return () => targetWindow.removeEventListener(HERO_REPLAY_EVENT, run);
  }, [eventTarget]);
  const keyReplay: JSX.KeyboardEventHandler<HTMLHeadingElement> = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      replay();
    }
  };

  return (
    <div id="hero-wordmark-wrap" hidden={!visible} data-overlap={String(overlap)} class="pointer-events-none relative z-0 select-none text-center">
      <svg id="sg-shuffle-defs-svg" class="pointer-events-none absolute h-0 w-0 overflow-hidden" aria-hidden="true">
        <defs id="sg-shuffle-defs" ref={defsRef} />
      </svg>
      <h1
        id="hero-wordmark"
        ref={wordmarkRef}
        class="sg-hero-wordmark pointer-events-auto mx-auto cursor-pointer"
        role="button"
        tabIndex={0}
        data-tooltip={lang.value === 'zh-CN' ? '重播顶部标语动画' : 'Replay wordmark animation'}
        onClick={replay}
        onKeyDown={keyReplay}
      />
    </div>
  );
}
