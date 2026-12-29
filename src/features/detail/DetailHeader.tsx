import { useEffect, useRef, useState } from 'preact/hooks';
import { pinSaveFailure } from '../../core/featured-nodes';
import { formatCityName } from '../../core/format';
import { bilingual, t } from '../../core/i18n';
import { formatNodeGroupsLabel } from '../../core/nodes';
import { copyInstanceLink } from '../../core/route';
import { mobileAppMode } from '../../core/store';
import type { LangCode, NormalizedNode } from '../../core/types';
import { FlagBadge } from '../../data/flags';
import { Icon } from '../../ui/icons';
import { NodeBadge } from '../../ui/primitives';
import { clearTactileError, showTactileError, tactileActivation, TactileButton, vibrateTap } from '../../ui/tactile';

export interface DetailHeaderProps {
  readonly open: boolean;
  readonly presentationId: number;
  readonly node: NormalizedNode;
  readonly lang: LangCode;
  readonly loggedIn: boolean;
  readonly pinned?: boolean;
  readonly onPinnedChange?: (pinned: boolean) => void;
  readonly onClose: () => void;
  readonly copyLink?: (nodeId: string, host: HTMLElement | null, isCurrent?: () => boolean) => Promise<boolean>;
}

type CopyState = 'idle' | 'copied' | 'failed';
interface CopyFeedback { readonly state: CopyState; readonly presentationId: number }

export function DetailHeader({
  open, presentationId, node, lang, loggedIn, pinned = false, onPinnedChange, onClose,
  copyLink = (nodeId, host, isCurrent) => copyInstanceLink(nodeId, { host, isCurrent }),
}: DetailHeaderProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const announceFrame = useRef(0);
  const lastAnnouncement = useRef('');
  const [announcement, setAnnouncement] = useState('');
  const attemptRef = useRef(0);
  const openRef = useRef(open);
  const presentationRef = useRef(presentationId);
  const nodeRef = useRef(node.uuid);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [feedback, setFeedback] = useState<CopyFeedback>({ state: 'idle', presentationId });
  openRef.current = open;
  presentationRef.current = presentationId;
  nodeRef.current = node.uuid;

  useEffect(() => {
    const button = buttonRef.current;
    if (open) {
      setFeedback({ state: 'idle', presentationId });
      setAnnouncement('');
    }
    return () => {
      attemptRef.current += 1;
      clearTimeout(timerRef.current ?? undefined);
      timerRef.current = null;
      if (announceFrame.current) cancelAnimationFrame(announceFrame.current);
      announceFrame.current = 0;
      if (button) clearTactileError(button);
    };
  }, [open, presentationId, node.uuid]);

  const copy = async (button: HTMLButtonElement): Promise<void> => {
    if (!openRef.current) return;
    const touch = tactileActivation(button);
    if (touch && button.ownerDocument.activeElement !== button) button.focus({ preventScroll: true });
    const attempt = ++attemptRef.current;
    const session = presentationId;
    const nodeId = node.uuid;
    const isCurrent = (): boolean => openRef.current
      && session === presentationRef.current
      && nodeId === nodeRef.current
      && attempt === attemptRef.current;
    clearTimeout(timerRef.current ?? undefined);
    timerRef.current = null;
    if (announceFrame.current) cancelAnimationFrame(announceFrame.current);
    announceFrame.current = 0;
    clearTactileError(button);
    setAnnouncement('');
    setFeedback({ state: 'idle', presentationId: session });
    let copied = false;
    try { copied = await copyLink(nodeId, rootRef.current, isCurrent); } catch { copied = false; }
    if (!isCurrent()) return;
    const message = copied ? bilingual(lang, '已复制', 'Copied') : bilingual(lang, '复制失败', 'Copy failed');
    void button.offsetWidth;
    setFeedback({ state: copied ? 'copied' : 'failed', presentationId: session });
    if (button.closest('dialog')?.dataset.open === 'true') {
      if (!copied) showTactileError(button, touch);
      else if (touch) vibrateTap(10);
    }
    announceFrame.current = requestAnimationFrame(() => {
      announceFrame.current = 0;
      if (!isCurrent()) return;
      const next = message === lastAnnouncement.current ? `${message}\u00A0` : message;
      lastAnnouncement.current = next;
      setAnnouncement(next);
    });
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (isCurrent()) {
        setFeedback({ state: 'idle', presentationId: session });
        setAnnouncement('');
      }
    }, 1800);
  };

  const copyState = feedback.presentationId === presentationId ? feedback.state : 'idle';

  const status = node.online === null ? '—' : node.online
    ? bilingual(lang, '在线', 'Online') : bilingual(lang, '离线', 'Offline');
  const subtitle = [formatCityName(node.city, lang), formatNodeGroupsLabel(node, lang), [node.os, node.arch && `(${node.arch})`].filter(Boolean).join(' ')]
    .filter(Boolean).join(' · ');
  const copyAction = bilingual(lang, '复制链接', 'Copy link');
  const copyLabel = copyState === 'copied' ? bilingual(lang, '已复制', 'Copied')
    : copyState === 'failed' ? bilingual(lang, '复制失败', 'Copy failed') : copyAction;
  const pinTip = pinned ? bilingual(lang, '取消置顶', 'Unpin server') : bilingual(lang, '置顶服务器', 'Pin server');
  const pinButtonProps = {
    id: 'btn-detail-pin',
    'aria-pressed': pinned,
    'data-pinned': String(pinned),
    'data-tooltip': pinTip,
    title: pinTip,
    onClick: () => onPinnedChange?.(!pinned),
  };

  return (
    <div ref={rootRef} class="sg-detail-sheet-head">
      <div class="sg-sheet-handle-bar" aria-hidden="true"><span class="sg-sheet-handle" /></div>
      <div class="sg-sheet-drag-head flex items-start justify-between gap-3 [[data-mobile-app=true]_&]:pt-4">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class="inline-flex min-w-0 max-w-full items-center gap-2">
              <FlagBadge region={node.region} size="lg" />
              <h1 id="detail-title" title={node.name} tabIndex={mobileAppMode.value ? -1 : undefined} autofocus={mobileAppMode.value} class="min-w-0 truncate text-[18px] font-semibold leading-[1.2] tracking-[-0.022em] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--focus-line)">{node.name}</h1>
            </span>
            <span class="inline-flex shrink-0 items-center gap-2">
              <NodeBadge class="sg-detail-presence" tone={node.online === null ? 'text-muted-foreground' : node.online ? 'text-(--sg-success)' : 'text-(--sg-danger)'}>
                <span aria-hidden="true" class="h-[6px] w-[6px] shrink-0 rounded-[1.5px] bg-current" />
                <span>{status}</span>
              </NodeBadge>
              {loggedIn === true ? <NodeBadge
                class="sg-pin-btn cursor-pointer transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)"
                buttonProps={pinButtonProps}
              >
                <Icon name="pin" class="sg-pin-icon h-3 w-3 shrink-0" stroke-width={1.9} />
                <span id="detail-pin-label">{pinned ? bilingual(lang, '取消置顶', 'Unpin') : t(lang, 'pinned')}</span>
              </NodeBadge> : pinned && <NodeBadge><Icon name="pin" class="h-2.5 w-2.5 shrink-0" stroke-width={2} /><span>{t(lang, 'pinned')}</span></NodeBadge>}
            </span>
          </div>
          <div id="detail-subtitle" title={subtitle} class="mt-1 truncate text-[13px] leading-[1.4] text-muted-foreground">{subtitle}</div>
          <p role="status" class="sg-text-pretty empty:hidden text-xs leading-[1.4] text-(--sg-danger)">{open && loggedIn && pinSaveFailure.value === 'detail' ? bilingual(lang, '未能保存置顶节点', 'Pinned nodes could not be saved') : ''}</p>
          {node.public_remark && <div key={`${presentationId}:${node.uuid}`} title={node.public_remark} tabIndex={0}
            class="sg-detail-remark sg-scroll-thin mt-1 sg-text-pretty text-xs leading-[1.45] text-(--sg-subtle-fg) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--focus-line)">
            {node.public_remark}
          </div>}
        </div>
        <div class="sg-detail-head-actions flex shrink-0 items-center gap-1">
          <TactileButton buttonRef={buttonRef} tactile="result" nativePulse={() => openRef.current}
            id="btn-copy-detail"
            data-slot="button"
            data-variant="ghost"
            class="sg-copy-btn inline-flex h-8 min-w-8 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)"
            aria-label={copyAction}
            data-tooltip={copyAction}
            title={copyAction}
            data-copied={copyState === 'copied' ? '' : undefined}
            data-failed={copyState === 'failed' ? '' : undefined}
            onClick={(event) => void copy(event.currentTarget)}
          >
            <span class="sg-action-icon-stack" aria-hidden="true">
              <Icon name="link" class="sg-copy-icon-link h-3.5 w-3.5 shrink-0" />
              <Icon name="check" class="sg-action-icon-check h-3.5 w-3.5 shrink-0" />
              <Icon name="circle-alert" class="sg-copy-icon-fail h-3.5 w-3.5 shrink-0" />
            </span>
            <span class="sg-copy-label">{copyLabel}</span>
            <span class="sg-copy-feedback" aria-hidden="true">{copyState === 'failed' ? bilingual(lang, '失败', 'Failed') : bilingual(lang, '已复制', 'Copied')}</span>
          </TactileButton>
          <span id="detail-copy-status" role="status" class="sr-only">{announcement}</span>
          {!mobileAppMode.value && <button id="btn-close-detail" type="button" data-slot="button" data-variant="ghost" autofocus class="sg-touch-close inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" aria-label={bilingual(lang, '关闭', 'Close')} onClick={onClose}>
            <Icon name="close" class="h-4 w-4" />
          </button>}
        </div>
      </div>
    </div>
  );
}

export default DetailHeader;
