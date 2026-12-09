import type { TargetedKeyboardEvent } from 'preact';

export function activateNodeFromKeyboard(
  event: TargetedKeyboardEvent<HTMLElement>,
  nodeId: string,
  onOpenDetail: (uuid: string, invoker: HTMLElement) => void,
): void {
  if (event.target !== event.currentTarget || event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  onOpenDetail(nodeId, event.currentTarget);
}
