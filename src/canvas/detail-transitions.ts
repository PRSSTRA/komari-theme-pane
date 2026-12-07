import type { DetailTab, HistoryHours } from '../core/types';
import { createCubicBezier, type EasingFunction } from './easing';

export type DetailTransitionKind = 'tab' | 'range' | 'ping-expand' | 'state';
export type DetailChartState = 'loading' | 'empty' | 'ready';

export interface DetailTransitionChannel { readonly from: number; readonly to: number }
export type DetailTransitionChannels = Readonly<Record<string, DetailTransitionChannel>>;
export interface DetailTransitionOverride {
  readonly history?: unknown; readonly tab?: DetailTab; readonly pingFocus?: number;
}
export interface DetailStatusTransition {
  readonly from: string; readonly to: string; readonly swapAt?: number;
}

export interface DetailTransitionFrame {
  readonly kind: DetailTransitionKind;
  readonly progress: number;
  readonly easedProgress: number;
  readonly reveal: number;
  readonly pingExpandProgress: number;
  readonly channels: Readonly<Record<string, number>>;
  readonly override?: DetailTransitionOverride;
  readonly statusText?: string;
  readonly statusOpacity?: number;
  readonly statusTranslateY?: number;
  readonly tab?: DetailTab;
  readonly hours?: HistoryHours;
  readonly state?: DetailChartState;
}

export interface DetailTransitionRequest {
  readonly durationMs?: number;
  readonly fromReveal?: number;
  readonly toReveal?: number;
  readonly fromPingExpand?: number;
  readonly toPingExpand?: number;
  readonly easing?: EasingFunction;
  readonly channels?: DetailTransitionChannels;
  readonly override?: DetailTransitionOverride;
  readonly status?: DetailStatusTransition;
  readonly onFrame: (frame: DetailTransitionFrame) => void;
  readonly onComplete?: () => void;
  readonly onCancel?: () => void;
}

export interface DetailTransitionClock {
  readonly now: () => number;
  readonly requestFrame: (callback: FrameRequestCallback) => number;
  readonly cancelFrame: (handle: number) => void;
  readonly reducedMotion?: () => boolean;
}

interface ActiveTransition {
  readonly token: number;
  readonly request: DetailTransitionRequest;
  readonly descriptor: Pick<DetailTransitionFrame, 'kind' | 'tab' | 'hours' | 'state'>;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly easing: EasingFunction;
  readonly fromReveal: number;
  readonly toReveal: number;
  readonly fromPingExpand: number;
  readonly toPingExpand: number;
  frameHandle: number;
}

const EXPAND_EASING = createCubicBezier(0.22, 1, 0.36, 1);
const STATE_EASING = createCubicBezier(0.55, 0, 0.35, 1);
const STATUS_EASING = createCubicBezier(0.45, 0, 0.55, 1);

function browserClock(): DetailTransitionClock {
  return {
    now: () => performance.now(),
    requestFrame: (callback) => requestAnimationFrame(callback),
    cancelFrame: (handle) => cancelAnimationFrame(handle),
    reducedMotion: () => globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  };
}

export class DetailTransitionController {
  private readonly clock: DetailTransitionClock;
  private active: ActiveTransition | null = null;
  private sequence = 0;
  private disposed = false;

  constructor(clock: DetailTransitionClock = browserClock()) {
    this.clock = clock;
  }

  get running(): boolean {
    return this.active !== null;
  }

  switchTab(tab: DetailTab, request: DetailTransitionRequest): void {
    this.start('tab', { tab }, request);
  }

  switchRange(hours: HistoryHours, request: DetailTransitionRequest): void {
    this.start('range', { hours }, request);
  }

  setPingExpanded(expanded: boolean, request: DetailTransitionRequest): void {
    this.start('ping-expand', {}, {
      ...request,
      toPingExpand: request.toPingExpand ?? (expanded ? 1 : 0),
      easing: request.easing ?? EXPAND_EASING,
    });
  }

  fadeState(state: DetailChartState, request: DetailTransitionRequest): void {
    this.start('state', { state }, {
      ...request,
      easing: request.easing ?? STATE_EASING,
      durationMs: request.durationMs ?? (state === 'ready' ? 420 : 340),
    });
  }

  cancel(): void {
    const transition = this.active;
    if (!transition) return;
    this.active = null;
    this.sequence += 1;
    if (transition.frameHandle !== 0) this.clock.cancelFrame(transition.frameHandle);
    transition.request.onCancel?.();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const transition = this.active;
    this.active = null;
    this.sequence += 1;
    if (transition?.frameHandle) this.clock.cancelFrame(transition.frameHandle);
    transition?.request.onCancel?.();
  }

  private start(
    kind: DetailTransitionKind,
    descriptor: Pick<DetailTransitionFrame, 'tab' | 'hours' | 'state'>,
    request: DetailTransitionRequest,
  ): void {
    if (this.disposed) return;
    const previous = this.active;
    this.active = null;
    if (previous?.frameHandle) this.clock.cancelFrame(previous.frameHandle);
    const token = ++this.sequence;
    previous?.request.onCancel?.();
    if (this.disposed || this.sequence !== token || this.active !== null) return;
    const reduced = this.clock.reducedMotion?.() ?? false;
    const transition: ActiveTransition = {
      token,
      request,
      descriptor: { kind, ...descriptor },
      startedAt: this.clock.now(),
      durationMs: reduced ? 0 : Math.max(1, request.durationMs ?? 380),
      easing: request.easing ?? (kind === 'state' ? STATE_EASING : EXPAND_EASING),
      fromReveal: request.fromReveal ?? 1,
      toReveal: request.toReveal ?? 1,
      fromPingExpand: request.fromPingExpand ?? 0,
      toPingExpand: request.toPingExpand ?? 0,
      frameHandle: 0,
    };
    this.active = transition;
    if (reduced) {
      this.advance(transition, transition.startedAt);
      return;
    }
    transition.frameHandle = this.clock.requestFrame((now) => this.advance(transition, now));
  }

  private advance(transition: ActiveTransition, now: number): void {
    if (this.active?.token !== transition.token) return;
    transition.frameHandle = 0;
    const progress = transition.durationMs === 0
      ? 1
      : Math.max(0, Math.min(1, (now - transition.startedAt) / transition.durationMs));
    const easedProgress = transition.easing(progress);
    const channels: Record<string, number> = {};
    for (const [name, channel] of Object.entries(transition.request.channels ?? {})) {
      channels[name] = channel.from + (channel.to - channel.from) * easedProgress;
    }
    const status = transition.request.status;
    const swapAt = Math.min(0.999, Math.max(0.001, status?.swapAt ?? 0.45));
    const showingTarget = Boolean(status && progress >= swapAt);
    const statusProgress = status
      ? STATUS_EASING(showingTarget ? (progress - swapAt) / (1 - swapAt) : progress / swapAt) : undefined;
    transition.request.onFrame({
      ...transition.descriptor,
      progress,
      easedProgress,
      reveal: transition.fromReveal + (transition.toReveal - transition.fromReveal) * easedProgress,
      pingExpandProgress: transition.fromPingExpand
        + (transition.toPingExpand - transition.fromPingExpand) * easedProgress,
      channels,
      override: transition.request.override,
      statusText: status ? (showingTarget ? status.to : status.from) : undefined,
      statusOpacity: statusProgress === undefined ? undefined : showingTarget ? statusProgress : 1 - statusProgress,
      statusTranslateY: statusProgress === undefined ? undefined
        : showingTarget ? 3 * (1 - statusProgress) : -3 * statusProgress,
    });
    if (this.disposed || this.active?.token !== transition.token) return;
    if (progress >= 1) {
      this.active = null;
      transition.request.onComplete?.();
      return;
    }
    transition.frameHandle = this.clock.requestFrame((nextNow) => this.advance(transition, nextNow));
  }
}
