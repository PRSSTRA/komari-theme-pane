const CHARSET = 'qertyuiopasdfhjklzxcvbn';
const NARROW = 'ijlrtf';
const BLUR_STEPS = 10;

type Slot = { char: string; alert?: boolean };
interface Actor {
  cell: HTMLElement;
  track: HTMLElement;
  echoes: HTMLElement[];
  startY: number;
  startX: number;
  endX: number;
  delay: number;
  duration: number;
  kind: 'direct' | 'pair' | 'enter' | 'exit';
  blur: number;
  done: boolean;
}

function span(className: string, text?: string): HTMLElement {
  const element = document.createElement('span');
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function glyph(char: string, alert = false): HTMLElement {
  return span(`sg-shuffle-glyph ${alert ? 'sg-hero-wordmark-alert' : 'sg-hero-wordmark-ink'}`, char);
}

function cells(container: HTMLElement, text: string, alert = false) {
  const result: { char: string; cell: HTMLElement; track: HTMLElement; centerX: number }[] = [];
  for (const char of text) {
    if (char === ' ') {
      container.append(span('sg-shuffle-space', '\u00a0'));
    } else {
      const cell = span('sg-shuffle-cell');
      const track = span('sg-shuffle-track');
      track.append(glyph(char, alert));
      cell.append(track);
      container.append(cell);
      result.push({ char, cell, track, centerX: 0 });
    }
  }
  return result;
}

function scaleFor(element: HTMLElement, width: number): number {
  return element.offsetWidth > 0 && width > 0 ? width / element.offsetWidth : 1;
}

function sourceLayout(element: HTMLElement, text: string) {
  const size = parseFloat(getComputedStyle(element).fontSize) || 48;
  const scale = scaleFor(element, element.getBoundingClientRect().width);
  const probe = span('');
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none;white-space:pre;line-height:1;';
  element.append(probe);
  const widths = new Map<string, number>();
  let cursor = 0;
  const result = [];
  for (const char of text) {
    let width = char === ' ' ? size * 0.42 : widths.get(char);
    if (width === undefined) {
      probe.textContent = char;
      width = probe.getBoundingClientRect().width / scale;
      widths.set(char, width);
    }
    if (char !== ' ') result.push({ char, width, centerX: cursor + size * 0.055 + width * 0.5 });
    cursor += width + size * 0.11;
  }
  probe.remove();
  for (const item of result) item.centerX -= cursor * 0.5;
  return result;
}

function createBlurFilters(defs: SVGDefsElement, run: number): void {
  const svg = 'http://www.w3.org/2000/svg';
  for (let step = 1; step <= BLUR_STEPS; step++) {
    const filter = document.createElementNS(svg, 'filter');
    filter.id = `sg-shuffle-blur-${run}-${step}`;
    filter.setAttribute('x', '-15%');
    filter.setAttribute('y', '-90%');
    filter.setAttribute('width', '130%');
    filter.setAttribute('height', '280%');
    filter.setAttribute('color-interpolation-filters', 'sRGB');
    const blur = document.createElementNS(svg, 'feGaussianBlur');
    blur.setAttribute('stdDeviation', `0 ${(5.2 * (step / BLUR_STEPS) ** 1.4).toFixed(2)}`);
    filter.append(blur);
    defs.append(filter);
  }
}

function pick(pool: string, exclude: string): string {
  const banned = pool.indexOf(exclude);
  const index = Math.floor(Math.random() * (pool.length - Number(banned >= 0)));
  return pool.charAt(banned >= 0 && index >= banned ? index + 1 : index);
}

function scramble(char: string, amount: number, slots: Slot[]): void {
  const pool = 'ijlrtfI1|.,!:'.includes(char) ? NARROW : CHARSET;
  let previous = char.toLowerCase();
  for (let step = 0; step < amount; step++) {
    previous = pick(pool, previous);
    slots.push({ char: previous });
  }
}

function reel(cell: HTMLElement, track: HTMLElement, slots: Slot[], stride: number) {
  const echoes = slots.map(({ char, alert }, index) => {
    const echo = span('sg-shuffle-echo');
    echo.style.top = `${-(slots.length - index) * stride}px`;
    if (char) echo.append(glyph(char, alert));
    track.prepend(echo);
    return echo;
  });
  const startY = slots.length * stride;
  track.style.translate = `0px ${startY}px`;
  return { cell, track, echoes, startY, blur: 0, done: false };
}

export function createHeroShuffle(element: HTMLElement, defs: SVGDefsElement) {
  let run = 0;
  let frame = 0;
  let hold: ReturnType<typeof setTimeout> | undefined;
  let title = '';
  const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const clear = (): void => {
    run++;
    clearTimeout(hold);
    hold = undefined;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    defs.replaceChildren();
  };
  const staticText = (text: string, alert = false): void => {
    element.replaceChildren();
    element.setAttribute('aria-label', text);
    cells(element, text, alert);
  };
  const show = (text: string): void => { title = text; clear(); staticText(text); };
  const onMotion = (): void => { if (motion?.matches && frame) show(title); };
  motion?.addEventListener('change', onMotion);

  const replay = (to: string, from = '', lead = 0): void => {
    title = to;
    clear();
    const current = run;
    if (motion?.matches) {
      staticText(from || to, Boolean(from));
      if (from) hold = setTimeout(() => { hold = undefined; staticText(to); }, 2000);
      return;
    }
    element.replaceChildren();
    element.setAttribute('aria-label', from || to);
    createBlurFilters(defs, current);
    const source = from ? sourceLayout(element, from) : [];
    const target = cells(element, to);
    const rect = element.getBoundingClientRect();
    const scale = scaleFor(element, rect.width);
    const stride = Math.max(1, Math.ceil((element.offsetHeight || (parseFloat(getComputedStyle(element).fontSize) || 48) * 1.08) * 1.18));
    for (const item of target) {
      const box = item.cell.getBoundingClientRect();
      item.centerX = (box.left + box.width * 0.5 - rect.left - rect.width * 0.5) / scale;
    }
    const pairCount = Math.min(source.length, target.length);
    const sourceStart = Math.floor((source.length - pairCount) / 2);
    const targetStart = Math.floor((target.length - pairCount) / 2);
    const maxTarget = Math.max(1, ...target.map(({ centerX }) => Math.abs(centerX)));
    const maxSource = Math.max(1, ...source.map(({ centerX }) => Math.abs(centerX)));
    const delayCap = target.length > source.length ? 180 : target.length < source.length ? 220 : 280;
    const actors: Actor[] = target.map(({ char, cell, track, centerX }, index) => {
      const paired = index >= targetStart && index < targetStart + pairCount;
      const fromGlyph = paired ? source[sourceStart + index - targetStart] : undefined;
      const slots: Slot[] = from ? [{ char: fromGlyph?.char ?? '', alert: true }] : [];
      scramble(char, from ? 2 : 3, slots);
      const kind = !from ? 'direct' : paired ? 'pair' : 'enter';
      const startX = !from ? 0 : fromGlyph ? fromGlyph.centerX - centerX : (centerX >= 0 ? -14 : 14);
      if (from) cell.style.translate = `${startX.toFixed(2)}px 0px`;
      if (kind === 'enter') cell.style.opacity = '0';
      const delay = kind === 'direct' ? Math.random() * 340 : kind === 'pair'
        ? Math.random() * delayCap : 35 + Math.abs(centerX) / maxTarget * 135 + Math.random() * 110;
      return { ...reel(cell, track, slots, stride), kind, startX, endX: 0, delay, duration: 780 };
    });
    source.forEach(({ char, width, centerX }, index) => {
      if (index >= sourceStart && index < sourceStart + pairCount) return;
      const cell = span('sg-shuffle-exit-cell');
      cell.setAttribute('aria-hidden', 'true');
      const boxWidth = width + 2;
      const startX = centerX - boxWidth * 0.5;
      cell.style.width = `${boxWidth.toFixed(2)}px`;
      cell.style.translate = `${startX.toFixed(2)}px 0px`;
      const track = span('sg-shuffle-track');
      track.append(span('sg-shuffle-glyph invisible select-none', char));
      cell.append(track);
      element.append(cell);
      const slots = [{ char, alert: true }, { char: pick(CHARSET, char.toLowerCase()), alert: true }];
      const endX = startX + (centerX >= 0 ? -10 : 10);
      const delay = (1 - Math.abs(centerX) / maxSource) * 70 + Math.random() * 80;
      actors.push({ ...reel(cell, track, slots, stride), kind: 'exit', startX, endX, delay, duration: 480 });
    });

    const begin = (): void => {
      hold = undefined;
      if (current !== run) return;
      if (motion?.matches) { show(to); return; }
      element.setAttribute('aria-label', to);
      const epoch = performance.now() + (from ? 0 : lead);
      const tick = (now: number): void => {
        if (current !== run) return;
        const elapsed = now - epoch;
        const glide = from ? Math.max(0, Math.min(1, elapsed / 540)) : 1;
        const easedGlide = glide < 0.5 ? 4 * glide ** 3 : 1 - (-2 * glide + 2) ** 3 / 2;
        let active = glide < 1;
        for (const actor of actors) {
          if (from) {
            const x = actor.startX + (actor.endX - actor.startX) * easedGlide;
            actor.cell.style.translate = glide === 1 && actor.kind !== 'exit' ? '0px' : `${x.toFixed(2)}px 0px`;
          }
          if (actor.done) continue;
          if (elapsed <= actor.delay) { active = true; continue; }
          const u = Math.min(1, (elapsed - actor.delay) / actor.duration);
          const remaining = (1 - u) ** 5;
          const y = actor.startY * remaining;
          actor.track.style.translate = y <= 0.02 ? '0px' : `0px ${y.toFixed(2)}px`;
          if (actor.kind === 'enter') actor.cell.style.opacity = u >= 0.45 ? '' : Math.min(1, (1 - remaining) * 3.2).toFixed(3);
          if (actor.kind === 'exit') actor.cell.style.opacity = Math.max(0, 1 - (1 - remaining) * 1.35).toFixed(3);
          const velocity = (1 - u) ** 4;
          const blur = velocity < 0.08 ? 0 : Math.min(BLUR_STEPS, Math.round(velocity * BLUR_STEPS));
          if (actor.blur !== blur) {
            actor.blur = blur;
            actor.track.style.filter = blur ? `url(#sg-shuffle-blur-${current}-${blur})` : '';
          }
          actor.done = u === 1;
          active ||= !actor.done;
        }
        if (active) {
          frame = requestAnimationFrame(tick);
        } else {
          frame = 0;
          for (const actor of actors) {
            if (actor.kind === 'exit') actor.cell.remove();
            else for (const echo of actor.echoes) echo.remove();
          }
          defs.replaceChildren();
        }
      };
      frame = requestAnimationFrame(tick);
    };
    if (from) hold = setTimeout(begin, 2000);
    else begin();
  };
  return { show, replay, dispose: () => { clear(); motion?.removeEventListener('change', onMotion); } };
}
