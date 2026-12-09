import type { MapCluster, MapHit } from '../../canvas/world-map-renderer';
import { hitTestMapCluster, hitTestMapTouch } from '../../canvas/world-map-renderer';
import { activePopover } from '../../core/store';
import { supportsNativeTactileSwitch, vibrateTap } from '../../ui/tactile';
import type {
  TargetedFocusEvent, TargetedKeyboardEvent, TargetedMouseEvent, TargetedPointerEvent,
} from 'preact';
import { useEffect, useRef } from 'preact/hooks';

export interface TooltipClusterSelection {
  readonly key: string;
  readonly nodeIds: readonly string[];
}

export interface TooltipSelection {
  readonly nodeIds: readonly string[];
  readonly clusters: readonly TooltipClusterSelection[];
  readonly interactive: boolean;
  readonly pinned: boolean;
  readonly touchMode: boolean;
  readonly keyboard: boolean;
}

interface PointerPoint { readonly x: number; readonly y: number }

interface PointerDown extends PointerPoint {
  readonly id: number;
  readonly type: string;
  dragged: boolean;
  released: boolean;
}

interface RefValue<T> { current: T }

interface WorldMapInteractionOptions {
  readonly hitsRef: RefValue<readonly MapHit[]>;
  readonly drawnSizeRef: RefValue<{ width: number; height: number }>;
  readonly canvasRef: RefValue<HTMLCanvasElement | null>;
  readonly tooltipRef: RefValue<HTMLDivElement | null>;
  readonly keyboardRef: RefValue<HTMLButtonElement | null>;
  readonly clusters: readonly MapCluster[];
  readonly keyboardCluster: MapCluster | null;
  readonly currentIndex: number;
  readonly selection: TooltipSelection | null;
  readonly tooltipInteractive: boolean;
  readonly mobileAppMode: boolean;
  readonly onSelectNode: (uuid: string, invoker: HTMLElement) => void;
  readonly setSelection: (selection: TooltipSelection | null) => void;
  readonly setKeyboardNodeId: (uuid: string) => void;
}

function clusterSelection(cluster: MapCluster): TooltipClusterSelection {
  return { key: cluster.key, nodeIds: cluster.nodes.map((node) => node.uuid) };
}

function pointInTriangle(
  point: PointerPoint, first: PointerPoint, second: PointerPoint, third: PointerPoint,
): boolean {
  const x0 = third.x - first.x, y0 = third.y - first.y;
  const x1 = second.x - first.x, y1 = second.y - first.y;
  const x2 = point.x - first.x, y2 = point.y - first.y;
  const dot00 = x0 * x0 + y0 * y0, dot01 = x0 * x1 + y0 * y1, dot02 = x0 * x2 + y0 * y2;
  const dot11 = x1 * x1 + y1 * y1, dot12 = x1 * x2 + y1 * y2;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-6) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function inPointerCorridor(point: PointerPoint, anchor: PointerPoint, rect: DOMRect): boolean {
  if (rect.width < 1 || rect.height < 1) return false;
  const pad = 10;
  const topLeft = { x: rect.left - pad, y: rect.top - pad };
  const topRight = { x: rect.right + pad, y: rect.top - pad };
  const bottomLeft = { x: rect.left - pad, y: rect.bottom + pad };
  const bottomRight = { x: rect.right + pad, y: rect.bottom + pad };
  const inside = point.x >= topLeft.x && point.x <= topRight.x
    && point.y >= topLeft.y && point.y <= bottomLeft.y;
  return inside || pointInTriangle(point, anchor, topLeft, bottomRight)
    || pointInTriangle(point, anchor, topRight, bottomLeft);
}

export function useWorldMapInteraction(options: WorldMapInteractionOptions) {
  const {
    hitsRef, drawnSizeRef, canvasRef, tooltipRef, keyboardRef, clusters, keyboardCluster, currentIndex,
    selection, tooltipInteractive, mobileAppMode, onSelectNode, setSelection, setKeyboardNodeId,
  } = options;
  const hoverTimerRef = useRef<number | null>(null);
  const pointerDownRef = useRef<PointerDown | null>(null);
  const pointerRef = useRef<PointerPoint | null>(null);
  const hoverAnchorRef = useRef<PointerPoint | null>(null);
  const pointerOverTooltipRef = useRef(false);
  const selectionRef = useRef<TooltipSelection | null>(selection);
  const tooltipInteractiveRef = useRef(tooltipInteractive);
  selectionRef.current = selection;
  tooltipInteractiveRef.current = tooltipInteractive;

  const clearHoverTimer = (): void => {
    if (hoverTimerRef.current === null) return;
    window.clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = null;
  };
  useEffect(() => () => clearHoverTimer(), []);

  const closeSelection = (invoker?: HTMLElement): void => {
    const current = selectionRef.current;
    clearHoverTimer();
    selectionRef.current = null;
    pointerRef.current = hoverAnchorRef.current = null;
    pointerOverTooltipRef.current = false;
    const keyboard = keyboardRef.current;
    const focus = invoker ?? (tooltipRef.current?.contains(document.activeElement)
      ? current?.keyboard && keyboard && !keyboard.hidden ? keyboard : canvasRef.current : null);
    focus?.focus({ preventScroll: true });
    if (current) setSelection(null);
  };

  useEffect(() => {
    const closeOutside = (event: MouseEvent): void => {
      const target = event.target;
      const canvas = canvasRef.current;
      if (!selectionRef.current?.pinned || !(target instanceof Node)
        || canvas?.contains(target) || canvas?.parentElement?.closest('label')?.contains(target)
        || keyboardRef.current?.contains(target) || tooltipRef.current?.contains(target)) return;
      closeSelection();
    };
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || !selectionRef.current
        || activePopover.value || canvasRef.current?.closest('#sg-stage')?.querySelector('dialog[open]')) return;
      event.preventDefault();
      closeSelection();
    };
    document.addEventListener('click', closeOutside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('click', closeOutside, true);
      document.removeEventListener('keydown', escape);
    };
  }, []);

  const activateCluster = (cluster: MapCluster, keyboard: boolean): void => {
    if (selectionRef.current?.clusters[0]?.key !== cluster.key) closeSelection();
    else clearHoverTimer();
    const selected = clusterSelection(cluster);
    setSelection({
      nodeIds: selected.nodeIds,
      clusters: [selected],
      interactive: true,
      pinned: true,
      touchMode: false,
      keyboard,
    });
  };

  const localPoint = (clientX: number, clientY: number): readonly [number, number] => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const { width, height } = drawnSizeRef.current;
    return [(clientX - rect.left) * width / rect.width, (clientY - rect.top) * height / rect.height];
  };

  const pointerCluster = (point: PointerPoint): MapCluster | null => {
    const [x, y] = localPoint(point.x, point.y);
    return hitTestMapCluster(hitsRef.current, x, y);
  };

  const hoverRetained = (): boolean => {
    const tooltip = tooltipRef.current;
    return pointerOverTooltipRef.current
      || Boolean(tooltip && tooltip.contains(document.activeElement));
  };

  const showHover = (cluster: MapCluster, pointer: PointerPoint): void => {
    closeSelection();
    pointerRef.current = hoverAnchorRef.current = pointer;
    const selected = clusterSelection(cluster);
    setSelection({
      nodeIds: selected.nodeIds,
      clusters: [selected],
      interactive: cluster.nodes.length > 1,
      pinned: false,
      touchMode: false,
      keyboard: false,
    });
  };

  const scheduleHoverEnd = (delay: number, candidateKey?: string): void => {
    const current = selectionRef.current;
    if (!current || current.pinned || pointerOverTooltipRef.current) return;
    clearHoverTimer();
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      const latest = selectionRef.current;
      if (!latest || latest.pinned || hoverRetained()) return;
      const pointer = pointerRef.current;
      const hit = pointer && document.elementFromPoint(pointer.x, pointer.y) === canvasRef.current
        ? pointerCluster(pointer) : null;
      if (hit && hit.key === latest.clusters[0]?.key) return;
      if (hit && hit.key === candidateKey && pointer) showHover(hit, pointer);
      else closeSelection();
    }, delay);
  };

  const onCanvasPointerMove = (event: TargetedPointerEvent<HTMLCanvasElement>): void => {
    const down = pointerDownRef.current;
    if (event.pointerType === 'touch') {
      if (down?.id === event.pointerId && !down.dragged
        && Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8) down.dragged = true;
      return;
    }
    const pointer = { x: event.clientX, y: event.clientY };
    pointerRef.current = pointer;
    pointerOverTooltipRef.current = false;
    const cluster = pointerCluster(pointer);
    event.currentTarget.style.cursor = cluster ? 'pointer' : 'default';
    const current = selectionRef.current;
    if (current?.pinned || hoverRetained()) return;
    if (cluster && cluster.key === current?.clusters[0]?.key) {
      clearHoverTimer();
      hoverAnchorRef.current = pointer;
      return;
    }
    const tooltip = tooltipRef.current;
    const anchor = hoverAnchorRef.current;
    if (current && tooltipInteractiveRef.current && tooltip && anchor
      && inPointerCorridor(pointer, anchor, tooltip.getBoundingClientRect())) {
      scheduleHoverEnd(300, cluster?.key);
    } else if (cluster) {
      showHover(cluster, pointer);
    } else if (current && tooltipInteractiveRef.current) {
      scheduleHoverEnd(180);
    } else {
      closeSelection();
    }
  };

  const openDetail = (uuid: string, invoker: HTMLElement): void => {
    closeSelection(invoker);
    onSelectNode(uuid, invoker);
  };

  const onCanvasClick = (event: TargetedMouseEvent<HTMLElement>): void => {
    const target = event.target;
    const canvas = canvasRef.current;
    if (!canvas || target !== canvas) {
      pointerDownRef.current = null;
      if (target instanceof HTMLInputElement) event.stopPropagation();
      else event.preventDefault();
      return;
    }
    const down = pointerDownRef.current;
    pointerDownRef.current = null;
    const moved = Boolean(down && (down.dragged
      || Math.hypot(event.clientX - down.x, event.clientY - down.y) > 8));
    if (moved) {
      if (supportsNativeTactileSwitch()) event.preventDefault();
      return;
    }
    const [x, y] = localPoint(event.clientX, event.clientY);
    const pointerEvent = event as unknown as PointerEvent;
    const pointerType = down?.type || pointerEvent.pointerType;
    const touchMode = pointerType === 'touch' || (!pointerType
      && (mobileAppMode || window.matchMedia?.('(pointer: coarse)').matches));
    const matches = touchMode
      ? hitTestMapTouch(hitsRef.current, x, y)
      : (() => {
          const match = hitTestMapCluster(hitsRef.current, x, y);
          return match ? [match] : null;
        })();
    const tactileTap = Boolean(matches && event.isTrusted && down?.type === 'touch'
      && down.released && !down.dragged
      && (pointerEvent.pointerType === 'touch' ? pointerEvent.pointerId === down.id : event.detail > 0));
    if (supportsNativeTactileSwitch() && !tactileTap) event.preventDefault();
    if (!matches) {
      closeSelection();
      return;
    }
    event.stopPropagation();
    if (tactileTap) vibrateTap(10);
    if (!touchMode && matches[0]!.nodes.length === 1) {
      openDetail(matches[0]!.nodes[0]!.uuid, canvas);
      return;
    }
    const selectedClusters = matches.map(clusterSelection);
    const nodeIds = [...new Set(selectedClusters.flatMap((cluster) => cluster.nodeIds))];
    const previous = selectionRef.current;
    const same = previous?.clusters.length === selectedClusters.length
      && selectedClusters.every(({ key }) => previous.clusters.some((old) => old.key === key));
    if (same && previous.pinned) closeSelection();
    else {
      if (same) clearHoverTimer();
      else closeSelection();
      setSelection({
        nodeIds,
        clusters: selectedClusters,
        interactive: true,
        pinned: true,
        touchMode,
        keyboard: false,
      });
    }
  };

  const onKeyboard = (event: TargetedKeyboardEvent<HTMLButtonElement>): void => {
    if (!keyboardCluster) return;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') nextIndex = Math.max(0, currentIndex - 1);
    else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = Math.min(clusters.length - 1, currentIndex + 1);
    } else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = clusters.length - 1;
    else if (event.key === 'Enter') {
      event.preventDefault();
      activateCluster(keyboardCluster, true);
      return;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    if (nextIndex === currentIndex) return;
    if (selectionRef.current?.keyboard) closeSelection();
    setKeyboardNodeId(clusters[nextIndex]!.nodes[0]!.uuid);
  };

  const onCanvasPointerDown = (event: TargetedPointerEvent<HTMLCanvasElement>): void => {
    if (!event.isTrusted) return;
    pointerDownRef.current = { id: event.pointerId, type: event.pointerType,
      x: event.clientX, y: event.clientY, dragged: false, released: false };
  };

  const onCanvasPointerUp = (event: TargetedPointerEvent<HTMLCanvasElement>): void => {
    if (event.isTrusted && pointerDownRef.current?.id === event.pointerId) {
      pointerDownRef.current.released = true;
    }
  };

  const onCanvasPointerLeave = (event: TargetedPointerEvent<HTMLCanvasElement>): void => {
    if (event.pointerType === 'touch') return;
    event.currentTarget.style.cursor = 'default';
    pointerRef.current = null;
    if (selectionRef.current?.pinned || hoverRetained()) return;
    if (tooltipInteractiveRef.current) scheduleHoverEnd(260);
    else closeSelection();
  };

  const onTooltipBlur = (event: TargetedFocusEvent<HTMLDivElement>): void => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
      const pointer = pointerRef.current;
      scheduleHoverEnd(140, pointer ? pointerCluster(pointer)?.key : undefined);
    }
  };

  return {
    activateCluster,
    closeSelection,
    onCanvasClick,
    onCanvasPointerDown,
    onCanvasPointerLeave,
    onCanvasPointerMove,
    onCanvasPointerUp,
    onCanvasPointerCancel: (event: TargetedPointerEvent<HTMLCanvasElement>) => {
      if (pointerDownRef.current?.id === event.pointerId) pointerDownRef.current = null;
    },
    onKeyboard,
    onTooltipBlur,
    onTooltipFocus: clearHoverTimer,
    onTooltipPointerEnter: (event: TargetedPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === 'touch') return;
      pointerOverTooltipRef.current = true;
      pointerRef.current = null;
      clearHoverTimer();
    },
    onTooltipPointerLeave: (event: TargetedPointerEvent<HTMLDivElement>) => {
      if (event.pointerType === 'touch') return;
      pointerOverTooltipRef.current = false;
      scheduleHoverEnd(140);
    },
    selectTooltipNode: (uuid: string) => {
      const invoker = selectionRef.current?.keyboard ? keyboardRef.current : canvasRef.current;
      if (invoker) openDetail(uuid, invoker);
    },
  };
}
