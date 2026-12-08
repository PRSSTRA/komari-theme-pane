import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FLAG_CODES, FlagBadge } from '../src/data/flags';
import { bindTooltips } from '../src/ui/floating';
import { ICON_NAMES, Icon } from '../src/ui/icons';
import {
  DetailWellCard,
  GlassSwitch,
  NodeBadge,
  SegmentedTabs,
  Tag,
} from '../src/ui/primitives';
import { showTactileError, TactileButton } from '../src/ui/tactile';

const originalSwitchDescriptor = Object.getOwnPropertyDescriptor(
  HTMLInputElement.prototype, 'switch',
);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-pointer-hover');
  if (originalSwitchDescriptor) {
    Object.defineProperty(HTMLInputElement.prototype, 'switch', originalSwitchDescriptor);
  } else {
    Reflect.deleteProperty(HTMLInputElement.prototype, 'switch');
  }
});

describe('Solid Glass primitives', () => {
  it('omits data-checked when GlassSwitch is off and reports aria-checked', () => {
    const onCheckedChange = vi.fn();
    render(
      <GlassSwitch
        checked={false}
        aria-label="Show map"
        onCheckedChange={onCheckedChange}
      />,
    );

    const control = screen.getByRole('switch', { name: 'Show map' });
    expect(control.hasAttribute('data-checked')).toBe(false);
    expect(control.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(control);
    expect(onCheckedChange).toHaveBeenCalledWith(true);
  });

  it('includes data-checked only when GlassSwitch is on', () => {
    render(<GlassSwitch checked aria-label="Show map" />);

    const control = screen.getByRole('switch', { name: 'Show map' });
    expect(control.hasAttribute('data-checked')).toBe(true);
    expect(control.getAttribute('data-checked')).toBe('');
    expect(control.getAttribute('aria-checked')).toBe('true');
  });

  it('uses the Solid Glass specification shell for detail cards', () => {
    const { container } = render(
      <DetailWellCard title="System" icon={<Icon name="cpu" />}>
        Details
      </DetailWellCard>,
    );

    const shell = container.firstElementChild;
    expect(shell?.classList.contains('sg-spec-shell')).toBe(true);
    expect(shell?.classList.contains('bg-card')).toBe(true);
    expect(shell?.classList.contains('glass-panel')).toBe(false);
    expect(container.querySelector('.sg-spec-body')?.textContent).toBe('Details');
  });

  it('preserves node badge semantics and segmented tab interaction', () => {
    const onSelect = vi.fn();
    render(
      <div>
        <Tag>edge</Tag>
        <NodeBadge>online</NodeBadge>
        <SegmentedTabs
          ariaLabel="View"
          options={[
            { value: 'card', label: 'Cards', icon: <Icon name="grid" /> },
            { value: 'table', label: 'Table', icon: <Icon name="list" /> },
          ]}
          selected="card"
          onSelect={onSelect}
        />
      </div>,
    );

    expect(screen.getByText('online').classList.contains('km-node-badge')).toBe(true);
    expect(screen.getByText('edge').getAttribute('data-slot')).toBe('tag');
    expect(
      screen.getByRole('button', { name: 'Cards' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Table' }));
    expect(onSelect).toHaveBeenCalledWith('table');
  });
});

describe('vector registries', () => {
  it('renders all 33 vector flags and a region fallback', () => {
    const { container } = render(
      <div>
        {FLAG_CODES.map((code) => (
          <FlagBadge key={code} region={code} />
        ))}
        <FlagBadge region="" unsetLabel="Unset" />
      </div>,
    );

    const japan = container.querySelector<HTMLElement>('[data-tooltip="JP"]');
    const unset = container.querySelector<HTMLElement>('[data-tooltip="Unset"]');
    expect(japan?.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 24 18');
    expect(japan?.hasAttribute('title')).toBe(false);
    expect(unset?.getAttribute('aria-label')).toBe('Unset');
    expect(unset?.hasAttribute('title')).toBe(false);
  });

  it('renders every registered icon as an accessible decorative SVG', () => {
    const { container } = render(
      <div>
        {ICON_NAMES.map((name) => (
          <Icon key={name} name={name} data-icon={name} />
        ))}
      </div>,
    );

    expect(container.querySelectorAll('svg[data-icon]')).toHaveLength(ICON_NAMES.length);
    for (const name of ICON_NAMES) {
      const icon = container.querySelector(`svg[data-icon="${name}"]`);
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
      expect(icon?.childElementCount).toBeGreaterThan(0);
    }
  });

  it('exposes a labelled icon as an image', () => {
    render(<Icon name="globe" label="World map" />);
    expect(
      screen.getByRole('img', { name: 'World map' }).hasAttribute('aria-hidden'),
    ).toBe(false);
  });
});

describe('floating and tactile bridges', () => {
  it('reads data-tooltip without mutating title and unbinds listeners', () => {
    vi.useFakeTimers();
    const trigger = document.createElement('button');
    trigger.dataset.tooltip = 'Refresh telemetry';
    trigger.title = 'Native fallback';
    const tip = document.createElement('div');
    tip.id = 'tooltip';
    document.body.append(trigger, tip);
    const dispose = bindTooltips(tip);

    fireEvent.pointerOver(trigger, { pointerType: 'mouse' });
    vi.advanceTimersByTime(160);
    expect(tip.textContent).toBe('Refresh telemetry');
    expect(tip.dataset.open).toBe('true');
    expect(trigger.title).toBe('Native fallback');
    expect(trigger.getAttribute('aria-describedby')).toBe(tip.id);

    dispose();
    tip.textContent = '';
    fireEvent.pointerOver(trigger, { pointerType: 'mouse' });
    vi.advanceTimersByTime(200);
    expect(tip.textContent).toBe('');
    expect(trigger.title).toBe('Native fallback');
  });

  it('maps a tactile label hover to its previous button sibling', () => {
    vi.useFakeTimers();
    const host = document.createElement('span');
    const trigger = document.createElement('button');
    trigger.dataset.tooltip = 'Pinned node';
    const label = document.createElement('label');
    label.className = 'sg-tactile-label';
    const hit = document.createElement('span');
    label.append(hit);
    host.append(trigger, label);
    const tip = document.createElement('div');
    tip.id = 'tooltip';
    document.body.append(host, tip);
    const dispose = bindTooltips(tip);

    fireEvent.pointerOver(hit, { pointerType: 'mouse' });
    vi.advanceTimersByTime(160);
    expect(tip.textContent).toBe('Pinned node');
    expect(trigger.getAttribute('aria-describedby')).toBe(tip.id);

    dispose();
  });

  it('cleans tactile error shake state on animation end and fallback timeout', () => {
    vi.useFakeTimers();
    const target = document.createElement('button');
    document.body.append(target);
    Object.defineProperty(target, 'getAnimations', {
      configurable: true,
      value: () => [],
    });

    showTactileError(target, true);
    expect(target.classList.contains('sg-tactile-error')).toBe(true);
    const animationEnd = new Event('animationend');
    Object.defineProperty(animationEnd, 'animationName', {
      value: 'sg-tactile-error',
    });
    target.dispatchEvent(animationEnd);
    expect(target.classList.contains('sg-tactile-error')).toBe(false);

    showTactileError(target, true);
    expect(target.classList.contains('sg-tactile-error')).toBe(true);
    vi.advanceTimersByTime(800);
    expect(target.classList.contains('sg-tactile-error')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('renders a semantic tactile button', () => {
    render(<TactileButton tactile="tap" aria-label="Refresh">Refresh</TactileButton>);
    const button = screen.getByRole('button', { name: 'Refresh' });
    expect(button.getAttribute('data-tactile')).toBe('tap');
    expect(button.getAttribute('type')).toBe('button');
  });

  it('enables the native boolean switch mode on the tactile proxy input', () => {
    Object.defineProperty(HTMLInputElement.prototype, 'switch', {
      configurable: true,
      get(this: HTMLInputElement) {
        return this.hasAttribute('switch');
      },
      set(this: HTMLInputElement, enabled: boolean) {
        if (enabled) this.setAttribute('switch', '');
        else this.removeAttribute('switch');
      },
    });
    vi.stubGlobal('navigator', { maxTouchPoints: 1, vibrate: undefined });

    const { container } = render(<TactileButton tactile="tap" aria-label="Refresh">Refresh</TactileButton>);
    const button = screen.getByRole('button', { name: 'Refresh' });
    const input = container.querySelector<HTMLInputElement>('.sg-tactile-switch');
    expect(input?.hasAttribute('switch')).toBe(true);
    expect((input as HTMLInputElement & { switch: boolean }).switch).toBe(true);
    expect(button.nextElementSibling?.classList.contains('sg-tactile-label')).toBe(true);
  });
});
