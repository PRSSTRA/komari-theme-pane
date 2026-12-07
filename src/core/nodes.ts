import type { LangCode, NormalizedNode, SortKey } from './types';
import {
  CONTINENT_ORDER,
  continentForRegion,
  type Continent,
} from '../data/country-continents';
import { bilingual, t } from './i18n';

export const UNGROUPED_KEY = '__UNGROUPED__';

const CONTINENT_EN: Readonly<Record<Continent, string>> = {
  亚洲: 'Asia',
  欧洲: 'Europe',
  北美洲: 'North America',
  南美洲: 'South America',
  澳洲: 'Oceania',
  非洲: 'Africa',
};

const CONTINENT_ALIAS: Readonly<Record<string, Continent>> = {
  亚太: '亚洲',
  北美: '北美洲',
  南美: '南美洲',
  大洋洲: '澳洲',
  大洋: '澳洲',
  Asia: '亚洲',
  Europe: '欧洲',
  'North America': '北美洲',
  'South America': '南美洲',
  Oceania: '澳洲',
  Australia: '澳洲',
  Africa: '非洲',
};

export interface NodeQuery {
  group: string;
  search: string;
  onlyOnline: boolean;
  sortBy: SortKey;
  featuredNodes: readonly string[];
  showOfflineFirst: boolean;
  lang: LangCode;
}

export function groupKey(name: string): string {
  if (Object.hasOwn(CONTINENT_ALIAS, name)) return CONTINENT_ALIAS[name]!;
  return (CONTINENT_ORDER as readonly string[]).includes(name) ? name : `custom:${name}`;
}

export function formatGroupLabel(group: string, lang: LangCode): string {
  if (group === 'ALL') return t(lang, 'all');
  if (group === UNGROUPED_KEY) return bilingual(lang, '未分组', 'Ungrouped');
  if (lang === 'en' && Object.hasOwn(CONTINENT_EN, group)) return CONTINENT_EN[group as Continent];
  return group.startsWith('custom:') ? group.slice(7) : group;
}

export function getNodeGroupKeys(node: Pick<NormalizedNode, 'region' | 'group'>): string[] {
  const keys: string[] = [];
  const continent = continentForRegion(node.region);
  if (continent) keys.push(continent);
  const name = node.group.trim();
  if (name) {
    const key = groupKey(name);
    if (key !== continent) keys.push(key);
  }
  return keys.length > 0 ? keys : [UNGROUPED_KEY];
}

export function formatNodeGroupsLabel(
  node: Pick<NormalizedNode, 'region' | 'group'>,
  lang: LangCode,
): string {
  return getNodeGroupKeys(node).map((group) => formatGroupLabel(group, lang)).join(' / ');
}

export function isNodeFeatured(
  node: Pick<NormalizedNode, 'uuid'>,
  featuredNodes: readonly string[],
): boolean {
  return featuredNodes.includes(node.uuid);
}

export function filterAndSortNodes(
  nodes: readonly NormalizedNode[],
  query: NodeQuery,
): NormalizedNode[] {
  const search = query.search.trim().toLowerCase();
  return nodes
    .filter((node) => matchesNode(node, query, search))
    .sort((left, right) => compareNodes(left, right, query));
}

function matchesNode(node: NormalizedNode, query: NodeQuery, search: string): boolean {
  if (query.onlyOnline && !node.online) return false;
  if (query.group === 'ALL' && !search) return true;
  const groupKeys = getNodeGroupKeys(node);
  if (query.group !== 'ALL' && !groupKeys.includes(query.group)) return false;
  if (!search) return true;
  const groupSearch = groupKeys.map((group) => formatGroupLabel(group, query.lang)).join(' ');
  const haystack = [
    node.name,
    node.region,
    node.group,
    groupSearch,
    node.cpu_name,
    node.os,
    node.tags.join(' '),
  ].join(' ').toLowerCase();
  return haystack.includes(search);
}

function compareNodes(left: NormalizedNode, right: NormalizedNode, query: NodeQuery): number {
  if (query.sortBy === 'weight') {
    const leftPinned = isNodeFeatured(left, query.featuredNodes);
    const rightPinned = isNodeFeatured(right, query.featuredNodes);
    if (leftPinned !== rightPinned) return leftPinned ? -1 : 1;
    const offlineOrder = compareOffline(left, right, query.showOfflineFirst);
    return offlineOrder || left.weight - right.weight;
  }
  const offlineOrder = compareOffline(left, right, query.showOfflineFirst);
  if (offlineOrder) return offlineOrder;
  if (query.sortBy === 'cpu') return right.cpu - left.cpu;
  if (query.sortBy === 'ram') return right.ramUsed / right.ramTotal - left.ramUsed / left.ramTotal;
  if (query.sortBy === 'net') return right.netIn + right.netOut - (left.netIn + left.netOut);
  if (query.sortBy === 'traffic') {
    return right.totalUpGB + right.totalDownGB - (left.totalUpGB + left.totalDownGB);
  }
  return 0;
}

function compareOffline(left: NormalizedNode, right: NormalizedNode, enabled: boolean): number {
  if (!enabled || left.online === right.online) return 0;
  return left.online ? 1 : -1;
}
