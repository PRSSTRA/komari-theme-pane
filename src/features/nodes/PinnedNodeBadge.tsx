import type { JSX } from 'preact';
import type { LangCode, NormalizedNode } from '../../core/types';
import { Icon } from '../../ui/icons';
import { NodeBadge } from '../../ui/primitives';

interface Props {
  node: NormalizedNode;
  lang: LangCode;
  loggedIn: boolean;
  onUnpin: (id: string) => void;
}

export function PinnedNodeBadge({ node, lang, loggedIn, onUnpin }: Props) {
  const label = lang === 'en' ? 'Pinned' : '置顶';
  const content = <><Icon name="pin" class="size-3 shrink-0" /><span>{label}</span></>;
  if (loggedIn !== true) return <NodeBadge class="sg-pin-badge">{content}</NodeBadge>;

  const tip = lang === 'en' ? 'Click to unpin' : '点击取消置顶';
  const buttonProps = {
    'data-unpin-node': node.uuid,
    'data-tooltip': tip,
    title: tip,
    'aria-label': `${tip} ${node.name}`,
    onClick(event: JSX.TargetedMouseEvent<HTMLButtonElement>) {
      event.stopPropagation();
      onUnpin(node.uuid);
    },
    onKeyDown(event: JSX.TargetedKeyboardEvent<HTMLButtonElement>) { event.stopPropagation(); },
  };
  return <NodeBadge class="sg-pin-badge sg-pin-badge-btn" buttonProps={buttonProps}>{content}</NodeBadge>;
}
