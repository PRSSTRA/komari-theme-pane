import { signal } from '@preact/signals';
import { saveThemeSettings } from '../../core/komari';
import { siteSettings } from '../../core/store';

export const unpinSaveFailed = signal(false);

let saveQueue: Promise<void> = Promise.resolve();
let latestRequest = 0;

export function unpinFeaturedNode(nodeId: string): void {
  const featuredNodes = siteSettings.value.featured_nodes;
  const next = featuredNodes.filter((uuid) => uuid !== nodeId);
  if (next.length === featuredNodes.length) return;

  siteSettings.value = { ...siteSettings.value, featured_nodes: next };
  unpinSaveFailed.value = false;
  const request = ++latestRequest;
  saveQueue = saveQueue.then(async () => {
    try {
      await saveThemeSettings({ featured_nodes: [...next] });
      if (request === latestRequest) unpinSaveFailed.value = false;
    } catch {
      if (request === latestRequest) unpinSaveFailed.value = true;
    }
  });
}
