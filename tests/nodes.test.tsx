import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as KomariModule from '../src/core/komari';
import { normalizeNodes } from '../src/core/komari';
import { DEFAULT_PREFERENCES } from '../src/core/preferences';
import {
  connection,
  displayOverrides,
  group,
  lang,
  loading,
  loggedIn,
  nodes,
  onlyOnline,
  privateSite,
  resetStoreForTest,
  search,
  siteSettings,
} from '../src/core/store';
import type { NormalizedNode } from '../src/core/types';
import { GroupTabs } from '../src/features/nodes/GroupTabs';
import { NodeCardGrid } from '../src/features/nodes/NodeCardGrid';
import { NodesSection } from '../src/features/nodes/NodesSection';
import { NodeTableView } from '../src/features/nodes/NodeTableView';

const { saveThemeSettingsMock } = vi.hoisted(() => ({
  saveThemeSettingsMock: vi.fn(),
}));

vi.mock('../src/core/komari', async (importOriginal) => {
  const actual = await importOriginal<typeof KomariModule>();
  return { ...actual, saveThemeSettings: saveThemeSettingsMock };
});

function makeNode(overrides: Partial<NormalizedNode> = {}): NormalizedNode {
  return {
    uuid: 'tokyo', name: 'Tokyo Edge', region: 'JP', flag: '🇯🇵', group: 'Asia', city: 'Tokyo',
    lng: 139, lat: 35, os: 'Linux', kernel: '6.1', virt: 'KVM', arch: 'arm64', cpu_name: 'Ampere',
    cores: 4, physicalCores: 4, gpuName: '', public_remark: '', online: true, hasTelemetry: true,
    updatedAt: null, weight: 1, tags: ['edge', 'premium'], price: 'PRIVATE_PRICE',
    billingAmount: 'PRIVATE_BILLING', billingCycleDays: 30, autoRenewal: true,
    expiredDate: '2030-01-01', expireDays: 9, uptimeSec: 93_600, cpu: 42.5,
    ramUsed: 2, ramTotal: 4, diskUsed: 20, diskTotal: 100,
    swapUsedGB: 0, swapTotalGB: 0, netIn: 2, netOut: 3, trafficUsedTB: 0.4,
    trafficLimitTB: 1, totalUpGB: 20, totalDownGB: 30, load: 0.8, load5: 0.7,
    load15: 0.6, temp: 48, proc: 50, tcp: 8, udp: 3,
    ...overrides,
  };
}

const settings = {
  ...DEFAULT_PREFERENCES,
  show_pricing: true,
  show_traffic_bar: true,
  show_load_temp: true,
} as const;

beforeEach(() => {
  resetStoreForTest();
  lang.value = 'en';
  saveThemeSettingsMock.mockReset();
  saveThemeSettingsMock.mockResolvedValue(true);
});

afterEach(() => {
  cleanup();
  resetStoreForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('GroupTabs', () => {
  it('counts groups, updates selection, reveals the active tab, and releases observers', () => {
    const disconnect = vi.fn();
    const observe = vi.fn();
    class Observer {
      observe = observe;
      disconnect = disconnect;
    }
    vi.stubGlobal('ResizeObserver', Observer);
    const onSelect = vi.fn();
    const result = render(
      <GroupTabs
        nodes={[
          makeNode(),
          makeNode({ uuid: 'berlin', name: 'Berlin', region: 'DE', group: 'Europe' }),
          makeNode({ uuid: 'lab', name: 'Lab', region: '', group: '' }),
        ]}
        selected="ALL"
        lang="en"
        onSelect={onSelect}
      />,
    );
    expect(screen.getByRole('tab', { name: 'All 3' }).getAttribute('aria-selected')).toBe('true');
    const tablist = result.container.querySelector<HTMLElement>('#group-tabs')!;
    expect(tablist.classList.contains('sg-group-nav')).toBe(true);
    expect(tablist.classList.contains('bg-muted')).toBe(false);
    expect(tablist.dataset.variant).toBeUndefined();
    expect(tablist.querySelector('.sg-group-divider[role="separator"]')).not.toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Europe 1' }));
    expect(onSelect).toHaveBeenCalledWith('欧洲');
    expect(observe).toHaveBeenCalledTimes(1);
    result.unmount();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('moves roving focus with arrows, Home, and End, then activates with Enter or Space', () => {
    const onSelect = vi.fn();
    render(<GroupTabs nodes={[
      makeNode(),
      makeNode({ uuid: 'berlin', name: 'Berlin', region: 'DE', group: 'Europe' }),
      makeNode({ uuid: 'lab', name: 'Lab', region: '', group: '' }),
    ]} selected="ALL" lang="en" onSelect={onSelect}/>);
    const tabs = screen.getAllByRole<HTMLButtonElement>('tab');
    const first = tabs[0]!;
    const second = tabs[1]!;
    const last = tabs.at(-1)!;

    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(second);
    expect(first.tabIndex).toBe(-1);
    expect(second.tabIndex).toBe(0);
    expect(onSelect).not.toHaveBeenCalled();

    fireEvent.keyDown(second, { key: 'End' });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith(last.dataset.group);

    fireEvent.keyDown(last, { key: 'Home' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: ' ' });
    expect(onSelect).toHaveBeenLastCalledWith('ALL');

    fireEvent.keyDown(first, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(last);
  });
});

describe('NodesSection views and filtering', () => {
  it('switches between card and table views while preserving Komari semantic classes', async () => {
    nodes.value = [makeNode()];
    const { container } = render(<NodesSection />);
    expect(container.querySelector('.km-node-display')).not.toBeNull();
    expect(container.querySelector('.km-node-card')).not.toBeNull();
    expect(container.querySelector('.km-node-badge')).not.toBeNull();
    expect(container.querySelector('.km-ui-table')).toBeNull();

    act(() => { displayOverrides.value = { view: 'table' }; });
    await waitFor(() => expect(container.querySelector('.km-ui-table')).not.toBeNull());
    expect(container.querySelector('.km-ui-table-row')).not.toBeNull();
    expect(container.querySelector('.sg-table-body')).not.toBeNull();
    expect(container.querySelector('.km-node-card')).toBeNull();
  });

  it('combines group, search, and online-only filters with the original no-match notice', async () => {
    nodes.value = [
      makeNode(),
      makeNode({ uuid: 'berlin', name: 'Berlin Core', region: 'DE', group: 'Europe' }),
      makeNode({ uuid: 'paris', name: 'Paris Offline', region: 'FR', group: 'Europe', online: false }),
    ];
    loading.value = false;
    connection.value = 'live';
    const selectGroup = (value: string) => { group.value = value; };
    render(<><GroupTabs nodes={nodes.value} selected="ALL" lang="en" onSelect={selectGroup} /><NodesSection /></>);
    fireEvent.click(screen.getByRole('tab', { name: 'Europe 2' }));
    await waitFor(() => expect(screen.queryByText('Tokyo Edge')).toBeNull());
    expect(screen.getByText('Berlin Core')).not.toBeNull();
    expect(screen.getByText('Paris Offline')).not.toBeNull();

    act(() => {
      onlyOnline.value = true;
      search.value = 'Paris';
    });
    expect(await screen.findByText('No nodes match current filters')).not.toBeNull();
    act(() => { connection.value = 'disconnected'; });
    expect(screen.getByRole('status').textContent).toBe('No nodes match current filters');
    act(() => { search.value = ''; });
    await waitFor(() => expect(screen.getByText('Berlin Core')).not.toBeNull());
  });

  it('restores the single private-site notice without leaking nodes', () => {
    nodes.value = [makeNode({ name: 'PRIVATE_NODE_NAME' })];
    privateSite.value = true;
    loggedIn.value = false;
    render(<NodesSection />);
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('Sign in to view nodes');
    expect(status.matches('#nodes-container > p')).toBe(true);
    expect(screen.queryByText('PRIVATE_NODE_NAME')).toBeNull();
    expect(document.querySelector('[data-node]')).toBeNull();
  });

  it('distinguishes initial connection and disconnect from a healthy empty list', () => {
    render(<NodesSection />);
    expect(screen.getByRole('status').textContent).toBe('Connecting to Komari…');
    act(() => { loading.value = false; connection.value = 'disconnected'; });
    expect(screen.getByRole('status').textContent).toBe('Not connected to Komari');
    act(() => { connection.value = 'live'; });
    expect(screen.getByRole('status').textContent).toBe('No nodes match current filters');
  });
});

describe('node activation', () => {
  it('opens cards by click, Enter, and Space with the stable trigger element', () => {
    const onOpenDetail = vi.fn();
    const items = [makeNode(), makeNode({ uuid: 'berlin', name: 'Berlin Core', region: 'DE' })];
    const { container } = render(
      <NodeCardGrid
        nodes={items}
        settings={settings}
        featuredNodes={['tokyo']}
        loggedIn
        lang="en"
        onOpenDetail={onOpenDetail}
      />,
    );
    const cards = [...container.querySelectorAll<HTMLElement>('.km-node-card')];
    fireEvent.click(cards[0]!);
    fireEvent.keyDown(cards[1]!, { key: 'Enter' });
    fireEvent.keyDown(cards[1]!, { key: ' ' });
    expect(onOpenDetail).toHaveBeenNthCalledWith(1, 'tokyo', cards[0]);
    expect(onOpenDetail).toHaveBeenNthCalledWith(2, 'berlin', cards[1]);
    expect(onOpenDetail).toHaveBeenNthCalledWith(3, 'berlin', cards[1]);
    expect(container.querySelectorAll('.km-node-badge').length).toBeGreaterThan(0);
  });

  it('opens table rows by click, Enter, and Space with the stable trigger element', () => {
    const onOpenDetail = vi.fn();
    const { container } = render(
      <NodeTableView
        nodes={[makeNode({ online: false })]}
        settings={settings}
        featuredNodes={['tokyo']}
        loggedIn
        lang="en"
        onOpenDetail={onOpenDetail}
      />,
    );
    const row = container.querySelector<HTMLElement>('.km-ui-table-row')!;
    fireEvent.click(row);
    fireEvent.keyDown(row, { key: 'Enter' });
    fireEvent.keyDown(row, { key: ' ' });
    expect(onOpenDetail).toHaveBeenCalledTimes(3);
    expect(onOpenDetail).toHaveBeenLastCalledWith('tokyo', row);
    expect(screen.getAllByText('Offline').length).toBeGreaterThan(0);
  });

  it('unpins from card and table buttons without opening detail', () => {
    const cardOpen = vi.fn();
    const cardUnpin = vi.fn();
    const card = render(<NodeCardGrid nodes={[makeNode()]} settings={settings}
      featuredNodes={['tokyo']} loggedIn lang="en" onOpenDetail={cardOpen}
      onUnpin={cardUnpin}/>);
    const cardButton = screen.getByRole('button', { name: 'Click to unpin Tokyo Edge' });
    expect(cardButton.dataset.tooltip).toBe('Click to unpin');
    expect(cardButton.title).toBe('Click to unpin');
    fireEvent.click(cardButton);
    expect(cardUnpin).toHaveBeenCalledWith('tokyo');
    expect(cardOpen).not.toHaveBeenCalled();
    card.unmount();

    const tableOpen = vi.fn();
    const tableUnpin = vi.fn();
    render(<NodeTableView nodes={[makeNode()]} settings={settings}
      featuredNodes={['tokyo']} loggedIn lang="en" onOpenDetail={tableOpen}
      onUnpin={tableUnpin}/>);
    const tableButton = screen.getByRole('button', { name: 'Click to unpin Tokyo Edge' });
    fireEvent.click(tableButton);
    expect(tableUnpin).toHaveBeenCalledWith('tokyo');
    expect(tableOpen).not.toHaveBeenCalled();
  });

  it('surfaces a failed unpin save instead of swallowing it', async () => {
    saveThemeSettingsMock.mockRejectedValueOnce(new Error('save failed'));
    siteSettings.value = { ...siteSettings.value, featured_nodes: ['tokyo'] };
    loggedIn.value = true;
    render(<NodeCardGrid nodes={[makeNode()]} settings={settings}
      featuredNodes={['tokyo']} loggedIn lang="en" onOpenDetail={vi.fn()}/>);

    fireEvent.click(screen.getByRole('button', { name: 'Click to unpin Tokyo Edge' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('could not be saved'));
    expect(siteSettings.peek().featured_nodes).toEqual([]);
  });

  it('keeps pinned badges read-only for signed-out visitors', () => {
    const card = render(<NodeCardGrid nodes={[makeNode()]} settings={settings}
      featuredNodes={['tokyo']} loggedIn={false} lang="en" onOpenDetail={vi.fn()}/>);
    expect(card.container.querySelector('[data-unpin-node]')).toBeNull();
    expect(card.container.textContent).toContain('Pinned');
    card.unmount();

    const table = render(<NodeTableView nodes={[makeNode()]} settings={settings}
      featuredNodes={['tokyo']} loggedIn={false} lang="en" onOpenDetail={vi.fn()}/>);
    expect(table.container.querySelector('[data-unpin-node]')).toBeNull();
    expect(table.container.textContent).toContain('Pinned');
  });
});

describe('billing privacy', () => {
  it('never renders price, billingAmount, or expireDays while logged out, then shows them after login', async () => {
    nodes.value = [makeNode()];
    displayOverrides.value = { show_pricing: true };
    const { container } = render(<NodesSection />);
    expect(container.textContent).not.toContain('PRIVATE_PRICE');
    expect(container.textContent).not.toContain('PRIVATE_BILLING');
    expect(container.textContent).not.toContain('9d');

    act(() => { loggedIn.value = true; });
    await waitFor(() => expect(container.textContent).toContain('PRIVATE_PRICE'));
    expect(container.textContent).toContain('PRIVATE_BILLING');
    expect(container.textContent).toContain('9d');

    act(() => { displayOverrides.value = { show_pricing: true, view: 'table' }; });
    await waitFor(() => expect(container.querySelector('.km-ui-table')).not.toBeNull());
    expect(container.textContent).toContain('PRIVATE_PRICE');
    expect(container.textContent).toContain('PRIVATE_BILLING');
    expect(container.textContent).toContain('9d');
  });

  it('keeps billing fields out of both direct views when loggedIn is false', () => {
    const card = render(
      <NodeCardGrid nodes={[makeNode()]} settings={settings} featuredNodes={[]} loggedIn={false} lang="en" onOpenDetail={vi.fn()} />,
    );
    expect(card.container.textContent).not.toContain('PRIVATE_PRICE');
    expect(card.container.textContent).not.toContain('PRIVATE_BILLING');
    expect(card.container.textContent).not.toContain('9d');
    card.unmount();

    const table = render(
      <NodeTableView nodes={[makeNode()]} settings={settings} featuredNodes={[]} loggedIn={false} lang="en" onOpenDetail={vi.fn()} />,
    );
    expect(table.container.textContent).not.toContain('PRIVATE_PRICE');
    expect(table.container.textContent).not.toContain('PRIVATE_BILLING');
    expect(table.container.textContent).not.toContain('9d');
  });
});

describe('Plan B display options, densities, and node states', () => {
  const allOff = {
    ...DEFAULT_PREFERENCES,
    show_total_traffic: false,
    show_traffic_bar: false,
    show_tags: false,
    show_load_temp: false,
    show_pricing: false,
  } as const;

  it('fuses live rate, total traffic, and quota inside borderless .sg-stat-tile.sg-card-traffic, omits .sg-card-ext when options are off, and keeps header clean', () => {
    const bare = render(
      <NodeCardGrid nodes={[makeNode()]} settings={allOff} featuredNodes={[]} loggedIn lang="en" onOpenDetail={vi.fn()} />,
    );
    const metaRow = bare.container.querySelector('.sg-card-meta-row')!;
    expect(bare.container.querySelector('.km-node-card [data-m-dot]')).toBeNull();
    expect(metaRow.querySelector('.km-node-badge')).not.toBeNull();
    expect(metaRow.querySelector('[data-m-uptime]')?.textContent).toBe('1d 2h');
    expect(metaRow.textContent).not.toContain('Asia');
    expect(metaRow.textContent).not.toContain('·');

    const bareTraffic = bare.container.querySelector('.sg-stat-tile.sg-card-traffic')!;
    expect(bareTraffic.querySelector('.sg-traffic-live [data-m-up]')?.textContent).toBe('3.0 MB/s');
    expect(bareTraffic.querySelector('.sg-traffic-live [data-m-down]')?.textContent).toBe('2.0 MB/s');
    expect(bareTraffic.querySelector('.sg-traffic-total')).toBeNull();
    expect(bareTraffic.querySelector('[data-m-totup]')).toBeNull();
    expect(bareTraffic.querySelector('.sg-card-quota')).toBeNull();
    expect(bare.container.querySelector('.sg-card-ext')).toBeNull();
    expect(bare.container.querySelector('.sg-card-stats')).toBeNull();
    expect(bare.container.querySelector('[data-m-load]')).toBeNull();
    bare.unmount();

    const full = render(
      <NodeCardGrid
        nodes={[makeNode({ tags: ['t1', 't2', 't3', 't4', 't5'] })]}
        settings={{ ...settings, show_total_traffic: true, show_tags: true }}
        featuredNodes={[]}
        loggedIn
        lang="en"
        onOpenDetail={vi.fn()}
      />,
    );
    const fullTraffic = full.container.querySelector('.sg-stat-tile.sg-card-traffic')!;
    const [upload, download] = fullTraffic.querySelectorAll('.sg-traffic-live');
    expect(upload?.textContent).toContain('Upload');
    expect(upload?.querySelector('[data-m-up]')?.textContent).toBe('3.0 MB/s');
    expect(upload?.querySelector('[data-m-totup]')?.textContent).toBe('20.0 GB');
    expect(download?.textContent).toContain('Download');
    expect(download?.querySelector('[data-m-down]')?.textContent).toBe('2.0 MB/s');
    expect(download?.querySelector('[data-m-totdown]')?.textContent).toBe('30.0 GB');
    const quota = fullTraffic.querySelector('.sg-card-quota')!;
    const quotaText = quota.textContent ?? '';
    expect(quotaText).toContain('Monthly Quota');
    expect(quotaText).toContain('0.40 TB / 1.0 TB');
    expect(quotaText).toContain('40%');
    expect(quota.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('40');

    const ext = full.container.querySelector('.sg-card-ext')!;
    expect(ext.textContent).not.toContain('·');
    const stats = ext.querySelector('.sg-card-stats')!;
    expect([...stats.querySelectorAll('dt')].map(el => el.textContent)).toEqual(['Load', 'Temp', 'Amount', 'Left']);
    expect(stats.querySelector('[data-m-load]')?.textContent).toBe('0.80');
    expect(stats.querySelector('[data-m-temp]')?.textContent).toBe('48.0°C');
    expect(stats.querySelector('[data-billing-price]')?.textContent).toBe('PRIVATE_PRICE');
    expect(stats.querySelector('[data-billing-amount]')?.textContent).toBe('PRIVATE_BILLING');
    const expire = stats.querySelector('[data-expire-days]')!;
    expect(expire.textContent).toBe('9d');
    expect(expire.classList.contains('sg-expire-pill')).toBe(true);
    expect(expire.classList.contains('sg-expire-normal')).toBe(true);

    const tagsRow = ext.querySelector('.sg-card-tags')!;
    expect(tagsRow.querySelectorAll('.sg-card-tag')).toHaveLength(3);
  });

  it('shows reported counts together, preserves zero and hides missing fields without an empty row', () => {
    const data = {
      full: { load: { load1: 0 }, temp: 46.2, process: 128, connections: { tcp: 1024, udp: 36 } },
      partial: { process: 0, connections: { udp: 0 } },
      empty: { connections: {} },
      offline: { process: 23, connections: { tcp: 21, udp: 9 } },
    };
    const normalized = normalizeNodes(Object.keys(data).map(uuid => ({ uuid, price: 28, currency: '¥', billing_cycle: 30 })), {
      online: ['full', 'partial', 'empty'], data,
    }, { loggedIn: true });
    const options = { ...allOff, show_process_connections: true };
    const props = { nodes: normalized, featuredNodes: [], lang: 'zh-CN' as const, onOpenDetail: () => {} };
    const view = render(<NodeCardGrid {...props} loggedIn={false} settings={options} />);
    const row = (id: string) => view.container.querySelector(`[data-node="${id}"] .sg-card-stats`);
    expect(row('full')?.textContent).toBe('进程128TCP1,024UDP36');
    expect(row('partial')?.textContent).toBe('进程0UDP0');
    expect(row('empty')).toBeNull();
    expect(row('offline')).toBeNull();
    const combined = { ...options, show_load_temp: true, show_pricing: true };
    view.rerender(<NodeCardGrid {...props} loggedIn settings={combined} />);
    expect(row('full')?.textContent).toBe('负载0.00温度46.2°C进程128TCP1,024UDP36');
    expect(row('partial')?.textContent).toBe('进程0UDP0');
    expect(view.container.querySelector('[data-node="full"] [data-billing-price]')?.textContent).toBe('¥ 28/月');
    view.rerender(<NodeCardGrid {...props} loggedIn={false} settings={combined} />);
    expect(view.container.querySelector('[data-billing-price]')).toBeNull();
    expect(row('empty')).toBeNull();
    view.rerender(<NodeCardGrid {...props} loggedIn={false} settings={allOff} />);
    expect(row('full')).toBeNull();
  });

  it('adapts fused traffic rows, zh-CN quota copy, stat warning tones, and privacy gating', () => {
    const totalOnly = render(
      <NodeCardGrid
        nodes={[makeNode()]}
        settings={{ ...allOff, show_total_traffic: true }}
        featuredNodes={[]}
        loggedIn={false}
        lang="zh-CN"
        onOpenDetail={vi.fn()}
      />,
    );
    expect(totalOnly.container.querySelector('.sg-stat-tile.sg-card-traffic [data-m-totup]')?.textContent).toBe('20.0 GB');
    expect(totalOnly.container.querySelector('.sg-stat-tile.sg-card-traffic [data-m-totdown]')?.textContent).toBe('30.0 GB');
    expect(totalOnly.container.querySelector('.sg-card-quota')).toBeNull();
    expect(totalOnly.container.querySelector('.sg-card-ext')).toBeNull();
    totalOnly.unmount();

    const loadWarm = render(
      <NodeCardGrid
        nodes={[
          makeNode({ uuid: 'warm', temp: 78, trafficUsedTB: 0.75 }),
          makeNode({ uuid: 'crit', temp: 88 }),
          makeNode({ uuid: 'notemp', temp: 0 }),
        ]}
        settings={{ ...allOff, show_load_temp: true, show_traffic_bar: true }}
        featuredNodes={[]}
        loggedIn={false}
        lang="zh-CN"
        onOpenDetail={vi.fn()}
      />,
    );
    const warmCard = loadWarm.container.querySelector<HTMLElement>('[data-node="warm"]')!;
    const warmStats = warmCard.querySelector('.sg-card-ext .sg-card-stats')!;
    const warmTile = warmStats.querySelector('dl')!;
    expect(warmTile.textContent).toContain('负载');
    expect(warmTile.textContent).toContain('温度');
    expect(warmTile.querySelector('[data-m-load]')?.textContent).toBe('0.80');
    expect(warmTile.querySelector<HTMLElement>('[data-m-temp]')?.textContent).toBe('78.0°C');
    expect(warmTile.querySelector<HTMLElement>('[data-m-temp]')?.style.color).toBe('var(--sg-warn)');
    expect(warmTile.textContent).not.toContain('·');
    expect([...warmCard.querySelectorAll('.sg-metric-label')].map((el) => el.textContent)).toEqual(['CPU', '内存', '磁盘']);
    expect([...warmCard.querySelectorAll('.sg-traffic-live .sg-stat-label')].map((el) => el.textContent)).toEqual(['上行', '下行']);
    expect(warmCard.querySelector('.sg-card-name')?.getAttribute('title')).toBe('Tokyo Edge');
    const zhQuota = warmCard.querySelector('.sg-stat-tile.sg-card-traffic .sg-card-quota')!;
    expect(zhQuota.textContent).toContain('月流量');
    expect(zhQuota.textContent).toContain('0.75 TB / 1.0 TB');
    expect(zhQuota.querySelector<HTMLElement>('.sg-card-quota-pct')?.style.color).toBe('var(--sg-warn)');
    const critCard = loadWarm.container.querySelector<HTMLElement>('[data-node="crit"]')!;
    expect(critCard.querySelector<HTMLElement>('[data-m-temp]')?.style.color).toBe('var(--sg-danger)');
    const noTempCard = loadWarm.container.querySelector<HTMLElement>('[data-node="notemp"]')!;
    const noTempTile = noTempCard.querySelector('.sg-card-stats dl')!;
    expect(noTempTile.querySelector('dt')?.textContent).toBe('负载');
    expect(noTempTile.textContent).not.toContain('温度');
    expect(noTempTile.querySelector('[data-m-load]')?.textContent).toBe('0.80');
    expect(noTempTile.querySelector('[data-m-temp]')).toBeNull();
    loadWarm.unmount();

    const billingOnly = render(
      <NodeCardGrid
        nodes={[
          makeNode({ uuid: 'soon', tags: [], expireDays: 5 }),
          makeNode({ uuid: 'urgent', tags: [], expireDays: 2 }),
        ]}
        settings={{ ...allOff, show_pricing: true }}
        featuredNodes={[]}
        loggedIn
        lang="en"
        onOpenDetail={vi.fn()}
      />,
    );
    const soonCard = billingOnly.container.querySelector<HTMLElement>('[data-node="soon"]')!;
    const soonStats = soonCard.querySelector('.sg-card-ext .sg-card-stats')!;
    const soonTile = soonStats.querySelector('dl')!;
    expect(soonTile.querySelector('[data-billing-price]')?.textContent).toBe('PRIVATE_PRICE');
    expect(soonTile.querySelector('[data-billing-amount]')?.textContent).toBe('PRIVATE_BILLING');
    expect(soonTile.textContent).not.toContain('·');
    expect(soonTile.querySelector('[data-expire-days]')?.classList.contains('sg-expire-warn')).toBe(true);
    const urgentCard = billingOnly.container.querySelector<HTMLElement>('[data-node="urgent"]')!;
    expect(urgentCard.querySelector('[data-expire-days]')?.classList.contains('sg-expire-danger')).toBe(true);
    billingOnly.unmount();

    const loadAndBilling = render(
      <NodeCardGrid
        nodes={[
          makeNode({ uuid: 'dual-zh', tags: [], temp: 0, price: '', billingAmount: '', expireDays: 5 }),
          makeNode({ uuid: 'dual-full', tags: ['bgp'], temp: 82, price: '$5/月', billingAmount: '$60/年', expireDays: 2 }),
        ]}
        settings={{ ...allOff, show_load_temp: true, show_process_connections: true, show_pricing: true, show_tags: true }}
        featuredNodes={[]}
        loggedIn
        lang="zh-CN"
        onOpenDetail={vi.fn()}
      />,
    );
    const dualZhCard = loadAndBilling.container.querySelector<HTMLElement>('[data-node="dual-zh"]')!;
    const dualZhTiles = [...dualZhCard.querySelectorAll('.sg-card-ext dl')];
    expect(dualZhTiles).toHaveLength(2);
    expect(dualZhTiles[0]!.querySelector('dt')?.textContent).toBe('负载');
    expect(dualZhTiles[0]!.querySelector('[data-m-temp]')).toBeNull();
    expect(dualZhTiles[1]!.querySelector('dt')?.textContent).toBe('剩余');
    expect(dualZhTiles[1]!.querySelector('[data-billing-price]')).toBeNull();
    expect(dualZhTiles[1]!.querySelector('[data-expire-days]')?.classList.contains('sg-expire-warn')).toBe(true);
    expect(dualZhCard.querySelector('.sg-card-tags')).toBeNull();

    const dualFullCard = loadAndBilling.container.querySelector<HTMLElement>('[data-node="dual-full"]')!;
    const dualFullTiles = [...dualFullCard.querySelectorAll('.sg-card-ext dl')];
    expect([...dualFullTiles[0]!.querySelectorAll('dt')].map(el => el.textContent)).toEqual(['负载', '温度', '进程', 'TCP', 'UDP']);
    expect(dualFullTiles[0]!.querySelector<HTMLElement>('[data-m-temp]')?.style.color).toBe('var(--sg-warn)');
    expect([...dualFullTiles[1]!.querySelectorAll('dt')].map(el => el.textContent)).toEqual(['金额', '剩余']);
    expect(dualFullTiles[1]!.querySelector('[data-billing-price]')?.textContent).toBe('$5/月');
    expect(dualFullTiles[1]!.querySelector('[data-billing-amount]')?.textContent).toBe('$60/年');
    expect(dualFullTiles[1]!.querySelector('[data-expire-days]')?.classList.contains('sg-expire-danger')).toBe(true);
    expect(dualFullTiles[1]!.querySelector('[data-expire-days]')?.textContent).toBe('2 天');
    expect(dualFullCard.querySelector('.sg-card-tags .sg-card-tag')?.textContent).toBe('bgp');
    loadAndBilling.unmount();

    const billingLoggedOut = render(
      <NodeCardGrid
        nodes={[makeNode({ tags: [] })]}
        settings={{ ...allOff, show_pricing: true }}
        featuredNodes={[]}
        loggedIn={false}
        lang="en"
        onOpenDetail={vi.fn()}
      />,
    );
    expect(billingLoggedOut.container.querySelector('.sg-card-ext')).toBeNull();
    expect(billingLoggedOut.container.querySelector('[data-billing-price]')).toBeNull();
  });

  it('applies compact, comfortable, and roomy density rules for tags and RAM/Disk capacity details', () => {
    const tagged = makeNode({ tags: ['a', 'b', 'c', 'd', 'e'], ramUsed: 3.4, ramTotal: 8, diskUsed: 68, diskTotal: 160 });

    const compact = render(
      <NodeCardGrid
        nodes={[tagged]}
        settings={{ ...settings, card_density: 'compact', show_tags: true }}
        featuredNodes={[]}
        loggedIn={false}
        lang="en"
        onOpenDetail={vi.fn()}
      />,
    );
    expect(compact.container.querySelector('[data-density="compact"]')).not.toBeNull();
    expect(compact.container.querySelectorAll('.sg-card-tag')).toHaveLength(2);
    expect(compact.container.querySelector('.sg-card-tag-more')?.textContent).toBe('+3');
    expect(compact.container.querySelector('.sg-card-tag-more')?.getAttribute('title')).toBe('c · d · e');
    expect(compact.container.querySelector('.sg-metric-cap')).toBeNull();
    compact.unmount();

    const comfortable = render(
      <NodeCardGrid
        nodes={[tagged]}
        settings={{ ...settings, card_density: 'comfortable', show_tags: true }}
        featuredNodes={[]}
        loggedIn={false}
        lang="en"
        onOpenDetail={vi.fn()}
      />,
    );
    expect(comfortable.container.querySelectorAll('.sg-card-tag')).toHaveLength(3);
    expect(comfortable.container.querySelector('.sg-card-tag-more')?.textContent).toBe('+2');
    expect(comfortable.container.querySelector('.sg-metric-cap')).toBeNull();
    comfortable.unmount();

    const roomy = render(
      <NodeCardGrid
        nodes={[tagged]}
        settings={{ ...settings, card_density: 'roomy', show_tags: true }}
        featuredNodes={[]}
        loggedIn={false}
        lang="en"
        onOpenDetail={vi.fn()}
      />,
    );
    expect(roomy.container.querySelector('[data-density="roomy"]')).not.toBeNull();
    expect(roomy.container.querySelectorAll('.sg-card-tag')).toHaveLength(4);
    expect(roomy.container.querySelector('.sg-card-tag-more')?.textContent).toBe('+1');
    const caps = [...roomy.container.querySelectorAll('.sg-metric-cap')].map((el) => el.textContent);
    expect(caps).toEqual(['3.4/8G', '68/160G']);
  });

  it('distinguishes missing quota readings from zero and known usage in cards and rows', () => {
    const props = {
      nodes: [
        makeNode({ uuid: 'missing', quotaKnown: false, trafficUsedTB: 0 }),
        makeNode({ uuid: 'zero', quotaKnown: true, trafficUsedTB: 0 }),
        makeNode({ uuid: 'known', quotaKnown: true, trafficUsedTB: 0.4 }),
      ],
      settings, featuredNodes: [], loggedIn: false, lang: 'en' as const, onOpenDetail: () => {},
    };
    for (const View of [NodeCardGrid, NodeTableView]) {
      const view = render(<View {...props} />);
      const quota = (id: string) => view.container.querySelector(`[data-node="${id}"] :is(.sg-card-quota, .sg-list-cell-quota)`)!;
      const missing = quota('missing');
      expect(missing.textContent).toContain('—');
      expect(missing.textContent).toMatch(/1(?:\.0)?\s*T/);
      expect(missing.textContent).not.toContain('0%');
      expect(missing.querySelector('[role="progressbar"], [aria-valuenow], [data-slot="progress-indicator"]')).toBeNull();
      expect(quota('zero').textContent).toContain('0.00');
      expect(quota('zero').querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('0');
      expect(quota('known').textContent).toContain('0.40');
      expect(quota('known').querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('40');
      view.unmount();
    }
  });

  it('renders offline zero-width bars, high-load amber state, and wide-row list dynamic columns', () => {
    const offline = makeNode({ uuid: 'off', name: 'Toronto', online: false, trafficLimitTB: 0 });
    const hot = makeNode({ uuid: 'hot', name: 'HK Hot', online: true, cpu: 92.4, tags: ['cmi', 'bgp', 'edge', 'vip'] });

    const card = render(
      <NodeCardGrid
        nodes={[offline, hot]}
        settings={{ ...settings, show_load_temp: true }}
        featuredNodes={[]}
        loggedIn={false}
        lang="en"
        onOpenDetail={vi.fn()}
      />,
    );
    const offlineCard = card.container.querySelector<HTMLElement>('[data-node="off"]')!;
    expect(offlineCard.classList.contains('sg-node-offline')).toBe(true);
    expect(offlineCard.querySelector('.sg-meta-danger')?.textContent).toContain('Offline');
    for (const metric of ['cpu', 'ram', 'disk']) {
      expect(offlineCard.querySelector<HTMLElement>(`[data-m-bar="${metric}"]`)?.style.width).toBe('0%');
      expect(offlineCard.querySelector(`[data-m-val="${metric}"]`)?.textContent).toBe('—');
    }
    expect(offlineCard.querySelector('[data-m-up]')?.textContent).toBe('—');
    expect(offlineCard.querySelector('[data-m-down]')?.textContent).toBe('—');
    expect(offlineCard.querySelector('[data-m-load]')).toBeNull();

    const hotCard = card.container.querySelector<HTMLElement>('[data-node="hot"]')!;
    expect(hotCard.querySelector('.sg-meta-warn')).not.toBeNull();
    card.unmount();

    const table = render(
      <NodeTableView
        nodes={[offline, hot]}
        settings={{ ...settings, card_density: 'roomy', show_total_traffic: true, show_traffic_bar: true, show_load_temp: true, show_tags: true }}
        featuredNodes={['hot']}
        loggedIn
        lang="en"
        onOpenDetail={vi.fn()}
      />,
    );
    expect(table.container.querySelector('.sg-table-shell')).toBeNull();
    expect(table.container.querySelector('.km-ui-table.sg-wide-list')).not.toBeNull();
    expect(table.container.querySelector('.sg-table-body')).not.toBeNull();
    expect(table.container.querySelector('[data-density="roomy"]')).not.toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Total Traffic' })).not.toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Monthly Quota' })).not.toBeNull();
    expect(screen.getByRole('columnheader', { name: 'Load / Temp' })).not.toBeNull();
    const offlineRow = table.container.querySelector<HTMLElement>('[data-node="off"]')!;
    expect(offlineRow.classList.contains('sg-node-offline')).toBe(true);
    expect(offlineRow.textContent).toContain('Unlimited');
    expect(offlineRow.querySelector('[data-m-load]')?.textContent).toBe('—');
    expect(offlineRow.querySelector('[data-m-uptime]')?.classList.contains('sg-meta-danger')).toBe(true);
    const hotRow = table.container.querySelector<HTMLElement>('[data-node="hot"]')!;
    expect(hotRow.textContent).toContain('cmi / bgp / edge / vip');
    expect(hotRow.querySelector('[data-m-uptime]')?.classList.contains('sg-meta-warn')).toBe(true);
    expect(hotRow.querySelector('[data-billing-price]')).not.toBeNull();
  });
});
