import { t } from '../../core/i18n';
import { connection, effectiveSettings, filteredNodes, lang, loading, loggedIn, nodes, openDetail, privateSite, siteSettings } from '../../core/store';
import { dashboardConnectionMessage } from '../header/ProbeEventsSection';
import { NodeCardGrid } from './NodeCardGrid';
import { NodeTableView } from './NodeTableView';

export interface NodesSectionProps {
  onOpenDetail?: (nodeId: string, trigger: HTMLElement) => void;
}

export function NodesSection({ onOpenDetail }: NodesSectionProps) {
  const currentLang = lang.value;
  const settings = effectiveSettings.value;
  const isLoggedIn = loggedIn.value === true;
  const openNode = onOpenDetail ?? ((nodeId: string) => { openDetail(nodeId); });
  const locked = privateSite.value && !isLoggedIn;
  const visibleNodes = locked ? [] : filteredNodes.value;
  const status = connection.value;
  const hasNodes = nodes.value.length > 0;
  return (
    <div id="nodes-container" class="km-node-display relative z-10" role="region" aria-label={currentLang === 'en' ? 'Nodes' : '节点'}>
      {visibleNodes.length === 0 ? (
        <p class="py-14 text-center text-xs" style={{ color: 'var(--muted-foreground)' }} role="status">
          {locked || loading.value || (status !== 'live' && !hasNodes)
            ? dashboardConnectionMessage(status, currentLang, locked, hasNodes)
            : t(currentLang, 'empty')}
        </p>
      ) : settings.view === 'card' ? (
        <NodeCardGrid
          nodes={visibleNodes}
          settings={settings}
          featuredNodes={siteSettings.value.featured_nodes}
          loggedIn={isLoggedIn}
          lang={currentLang}
          onOpenDetail={openNode}
        />
      ) : (
        <NodeTableView
          nodes={visibleNodes}
          settings={settings}
          featuredNodes={siteSettings.value.featured_nodes}
          loggedIn={isLoggedIn}
          lang={currentLang}
          onOpenDetail={openNode}
        />
      )}
    </div>
  );
}
