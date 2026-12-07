import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as KomariModule from '../src/core/komari';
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
import { unpinSaveFailed } from '../src/features/nodes/unpinQueue';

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
    ramUsed: 2, ramTotal: 4, diskUsed: 20, diskTotal: 100, swapUsed: 0, swapTotal: 0,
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
  saveThemeSettingsMock.mockResolvedValue(undefined);
  unpinSaveFailed.value = false;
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

  it('serializes card and table unpins and persists the latest complete list', async () => {
    let finishFirst: (() => void) | undefined;
    const firstSave = new Promise<void>((resolve) => { finishFirst = resolve; });
    saveThemeSettingsMock
      .mockImplementationOnce(() => firstSave)
      .mockResolvedValueOnce(undefined);
    siteSettings.value = { ...siteSettings.value, featured_nodes: ['tokyo', 'berlin'] };
    const card = render(<NodeCardGrid nodes={[makeNode()]} settings={settings}
      featuredNodes={['tokyo']} loggedIn lang="en" onOpenDetail={vi.fn()}/>);
    const table = render(<NodeTableView nodes={[makeNode({ uuid: 'berlin', name: 'Berlin Core' })]}
      settings={settings} featuredNodes={['berlin']} loggedIn lang="en" onOpenDetail={vi.fn()}/>);

    fireEvent.click(card.getByRole('button', { name: 'Click to unpin Tokyo Edge' }));
    fireEvent.click(table.getByRole('button', { name: 'Click to unpin Berlin Core' }));
    await waitFor(() => expect(saveThemeSettingsMock).toHaveBeenCalledTimes(1));
    expect(saveThemeSettingsMock.mock.calls[0]?.[0]).toEqual({ featured_nodes: ['berlin'] });

    act(() => { finishFirst?.(); });
    await waitFor(() => expect(saveThemeSettingsMock).toHaveBeenCalledTimes(2));
    expect(saveThemeSettingsMock.mock.calls[1]?.[0]).toEqual({ featured_nodes: [] });
    expect(siteSettings.value.featured_nodes).toEqual([]);
  });

  it('surfaces a failed unpin save instead of swallowing it', async () => {
    saveThemeSettingsMock.mockRejectedValueOnce(new Error('save failed'));
    siteSettings.value = { ...siteSettings.value, featured_nodes: ['tokyo'] };
    render(<NodeCardGrid nodes={[makeNode()]} settings={settings}
      featuredNodes={['tokyo']} loggedIn lang="en" onOpenDetail={vi.fn()}/>);

    fireEvent.click(screen.getByRole('button', { name: 'Click to unpin Tokyo Edge' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('could not be saved'));
    expect(unpinSaveFailed.value).toBe(true);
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
