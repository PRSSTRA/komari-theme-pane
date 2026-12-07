import {
  effectiveSettings,
  filteredNodes,
  group,
  lang,
  loggedIn,
  nodes,
  onlyOnline,
  openDetail,
  privateSite,
  search,
  siteSettings,
  toggleModal,
} from '../../core/store';
import { Icon } from '../../ui/icons';
import { TactileButton } from '../../ui/tactile';
import { GroupTabs } from './GroupTabs';
import { NodeCardGrid } from './NodeCardGrid';
import { NodeTableView } from './NodeTableView';

export interface NodesSectionProps {
  onOpenDetail?: (nodeId: string, trigger: HTMLElement) => void;
  onLogin?: (invoker: HTMLButtonElement) => void;
  onResetFilters?: () => void;
}

export function NodesSection({ onOpenDetail, onLogin, onResetFilters }: NodesSectionProps) {
  const currentLang = lang.value;
  const settings = effectiveSettings.value;
  const isLoggedIn = loggedIn.value === true;
  const openNode = onOpenDetail ?? ((nodeId: string) => { openDetail(nodeId); });
  const requestLogin = onLogin ?? (() => toggleModal('auth'));
  const resetFilters = onResetFilters ?? (() => {
    group.value = 'ALL';
    search.value = '';
    onlyOnline.value = false;
  });

  if (privateSite.value && !isLoggedIn) {
    return (
      <section class="km-node-display relative z-10 px-4 py-12" aria-labelledby="private-nodes-title">
        <div class="mx-auto flex max-w-md flex-col items-center gap-3 text-center" role="status">
          <Icon name="circle-alert" class="size-7 text-muted-foreground" />
          <h2 id="private-nodes-title" class="text-sm font-semibold">
            {currentLang === 'en' ? 'Sign in to view nodes' : '登录后查看节点'}
          </h2>
          <p class="text-xs text-muted-foreground">
            {currentLang === 'en'
              ? 'This private site keeps node data available to authenticated users only.'
              : '此站点为私有站点，节点数据仅对已登录用户开放。'}
          </p>
          <TactileButton
            class="mt-1 inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-xs font-medium"
            onClick={(event) => requestLogin(event.currentTarget)}
          >
            <Icon name="log-in" class="size-4" />
            {currentLang === 'en' ? 'Sign in' : '登录'}
          </TactileButton>
        </div>
      </section>
    );
  }

  const visibleNodes = filteredNodes.value;
  return (
    <section class="km-node-display relative z-10" aria-label={currentLang === 'en' ? 'Nodes' : '节点'}>
      <div class="px-4 pb-3">
        <GroupTabs
          nodes={nodes.value}
          selected={group.value}
          lang={currentLang}
          onSelect={(value) => { group.value = value; }}
        />
      </div>
      {visibleNodes.length === 0 ? (
        <div class="flex flex-col items-center gap-3 px-4 py-14 text-center" role="status">
          <p class="text-xs text-muted-foreground">
            {currentLang === 'en' ? 'No nodes match current filters' : '没有符合当前筛选条件的节点'}
          </p>
          <TactileButton
            class="inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium"
            onClick={resetFilters}
          >
            <Icon name="reset" class="size-3.5" />
            {currentLang === 'en' ? 'Reset filters' : '重置筛选'}
          </TactileButton>
        </div>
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
    </section>
  );
}
