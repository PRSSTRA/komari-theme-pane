import { computed, signal } from '@preact/signals';
import { captureThemeSettingsWrite, loggedIn, siteSettings } from './store';

type PinSource = 'nodes' | 'detail' | 'drawer';
const failedWrite = signal<{ source: PinSource; nodes: readonly string[] } | null>(null);
export const pinSaveFailure = computed(() => {
  const failure = failedWrite.value;
  return loggedIn.value && failure?.nodes === siteSettings.value.featured_nodes ? failure.source : null;
});

export function saveFeaturedNodes(featured_nodes: string[], source: PinSource): void {
  if (!loggedIn.peek()) return;
  const write = captureThemeSettingsWrite();
  siteSettings.value = { ...siteSettings.peek(), featured_nodes };
  failedWrite.value = null;
  void write({ featured_nodes }).catch(() => {
    // A later intent owns both the visible list and its feedback.
    if (siteSettings.peek().featured_nodes === featured_nodes) failedWrite.value = { source, nodes: featured_nodes };
  });
}

export function unpinFeaturedNode(nodeId: string): void {
  const previous = siteSettings.peek().featured_nodes;
  if (previous.includes(nodeId)) saveFeaturedNodes(previous.filter((uuid) => uuid !== nodeId), 'nodes');
}
