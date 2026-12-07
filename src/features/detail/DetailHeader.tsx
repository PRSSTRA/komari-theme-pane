import { useEffect, useRef, useState } from 'preact/hooks';
import { bilingual } from '../../core/i18n';
import { copyInstanceLink } from '../../core/route';
import type { LangCode, NormalizedNode } from '../../core/types';
import { FlagBadge } from '../../data/flags';
import { Icon } from '../../ui/icons';
import { NodeBadge } from '../../ui/primitives';
import { TactileButton } from '../../ui/tactile';

export interface DetailHeaderProps {
  readonly node: NormalizedNode;
  readonly lang: LangCode;
  readonly loggedIn: boolean;
  readonly pinned?: boolean;
  readonly onPinnedChange?: (pinned: boolean) => void;
  readonly onClose: () => void;
  readonly copyLink?: (nodeId: string, host: HTMLElement | null) => Promise<boolean>;
}

type CopyState = 'idle' | 'copied' | 'failed';

export function DetailHeader({
  node, lang, loggedIn, pinned = false, onPinnedChange, onClose,
  copyLink = (nodeId, host) => copyInstanceLink(nodeId, { host }),
}: DetailHeaderProps) {
  const rootRef = useRef<HTMLElement>(null);
  const attemptRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [copyState, setCopyState] = useState<CopyState>('idle');

  useEffect(() => () => {
    attemptRef.current += 1;
    clearTimeout(timerRef.current ?? undefined);
  }, []);
  useEffect(() => {
    attemptRef.current += 1;
    setCopyState('idle');
  }, [node.uuid]);

  const copy = async (): Promise<void> => {
    const attempt = ++attemptRef.current;
    clearTimeout(timerRef.current ?? undefined);
    setCopyState('idle');
    let copied = false;
    try { copied = await copyLink(node.uuid, rootRef.current); } catch { copied = false; }
    if (attempt !== attemptRef.current) return;
    setCopyState(copied ? 'copied' : 'failed');
    timerRef.current = setTimeout(() => {
      if (attempt === attemptRef.current) setCopyState('idle');
    }, 1600);
  };

  const status = node.online === null ? '—' : node.online
    ? bilingual(lang, '在线', 'Online') : bilingual(lang, '离线', 'Offline');
  const subtitle = [node.city, node.group, [node.os, node.arch && `(${node.arch})`].filter(Boolean).join(' ')]
    .filter(Boolean).join(' · ');
  const copyLabel = copyState === 'copied' ? bilingual(lang, '已复制', 'Copied')
    : copyState === 'failed' ? bilingual(lang, '复制失败', 'Copy failed') : bilingual(lang, '复制链接', 'Copy link');

  return (
    <header ref={rootRef} class="sg-detail-sheet-head">
      <div class="sg-sheet-handle-bar" aria-hidden="true"><span class="sg-sheet-handle" /></div>
      <div class="sg-sheet-drag-head flex items-start justify-between gap-3">
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span class="inline-flex min-w-0 max-w-full items-center gap-2">
              <FlagBadge region={node.region} size="lg" />
              <h1 id="detail-title" class="min-w-0 truncate text-[17px] font-semibold tracking-[-0.02em]">{node.name}</h1>
            </span>
            <span class="inline-flex shrink-0 items-center gap-2">
              <NodeBadge class="sg-detail-presence" tone={node.online === null ? 'text-muted-foreground' : node.online ? 'text-(--sg-success)' : 'text-(--sg-danger)'}>
                <span aria-hidden="true" class="h-[6px] w-[6px] shrink-0 rounded-[1.5px] bg-current" />
                <span>{status}</span>
              </NodeBadge>
              {loggedIn && <NodeBadge
                class="sg-pin-btn cursor-pointer transition-colors hover:bg-accent"
                buttonProps={{
                  id: 'btn-detail-pin',
                  'aria-pressed': pinned,
                  onClick: () => onPinnedChange?.(!pinned),
                }}
              >
                <Icon name="pin" class="h-3 w-3" />
                <span>{pinned ? bilingual(lang, '取消置顶', 'Unpin') : bilingual(lang, '置顶', 'Pin')}</span>
              </NodeBadge>}
            </span>
          </div>
          <p id="detail-subtitle" class="mt-1 truncate text-xs text-muted-foreground">{subtitle}</p>
          {node.public_remark && <p class="mt-0.5 truncate text-[11px] text-(--sg-subtle-fg)">{node.public_remark}</p>}
        </div>
        <div class="sg-detail-head-actions flex shrink-0 items-center gap-1">
          <TactileButton
            id="btn-copy-detail"
            class="sg-copy-btn inline-flex h-7 min-w-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)"
            aria-label={bilingual(lang, '复制链接', 'Copy link')}
            data-tooltip={bilingual(lang, '复制链接', 'Copy link')}
            data-copied={copyState === 'copied' ? '' : undefined}
            data-failed={copyState === 'failed' ? '' : undefined}
            onClick={() => void copy()}
          >
            <Icon name={copyState === 'failed' ? 'circle-alert' : copyState === 'copied' ? 'check' : 'link'} class="h-3.5 w-3.5" />
            <span class="sg-copy-label">{copyLabel}</span>
          </TactileButton>
          <span id="detail-copy-status" role="status" class="sr-only">{copyState === 'idle' ? '' : copyLabel}</span>
          <TactileButton id="btn-close-detail" autofocus class="sg-touch-close inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--focus-line)" aria-label={bilingual(lang, '关闭', 'Close')} onClick={onClose}>
            <Icon name="close" class="h-4 w-4" />
          </TactileButton>
        </div>
      </div>
    </header>
  );
}

export default DetailHeader;
