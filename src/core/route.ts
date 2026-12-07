export interface InstanceRouter {
  current(): string | null;
  sync(): string | null;
  open(nodeId: string): void;
  replace(nodeId: string | null): void;
  close(): void;
  dispose(): void;
}

export interface InstanceRouterOptions {
  onChange: (nodeId: string | null | undefined) => void;
  basePath?: string;
  target?: Window;
}

export interface CopyInstanceLinkOptions {
  basePath?: string;
  host?: HTMLElement | null;
  isCurrent?: () => boolean;
  target?: Window;
}

function basePrefix(basePath: string): string {
  const withSlash = basePath.startsWith('/') ? basePath : `/${basePath}`;
  const trimmed = withSlash.replace(/\/+$/, '');
  return trimmed === '' ? '' : trimmed;
}

function resolveInstancePath(pathname: string, basePath: string): string | null | undefined {
  const prefix = basePrefix(basePath).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`^${prefix}/instance/([^/]+)/?$`).exec(pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return undefined; // Detail path with invalid encoding, rather than the home route.
  }
}

export function parseInstancePath(pathname: string, basePath = '/'): string | null {
  return resolveInstancePath(pathname, basePath) ?? null;
}

export function buildInstancePath(
  nodeId: string | null,
  location: Pick<Location, 'search' | 'hash'>,
  basePath = '/',
): string {
  const prefix = basePrefix(basePath);
  const pathname = nodeId === null ? `${prefix}/` : `${prefix}/instance/${encodeURIComponent(nodeId)}`;
  return `${pathname}${location.search}${location.hash}`;
}

function routeState(state: unknown, paneDetail: boolean): Record<string, unknown> {
  const current = state !== null && typeof state === 'object' ? state as Record<string, unknown> : {};
  return { ...current, paneDetail };
}

export function createInstanceRouter(options: InstanceRouterOptions): InstanceRouter {
  const target = options.target ?? window;
  const basePath = options.basePath ?? '/';
  const current = (): string | null => parseInstancePath(target.location.pathname, basePath);
  const sync = (): string | null => {
    const nodeId = resolveInstancePath(target.location.pathname, basePath);
    options.onChange(nodeId);
    return nodeId ?? null;
  };
  const replace = (nodeId: string | null): void => {
    target.history.replaceState(
      routeState(target.history.state, nodeId !== null),
      '',
      buildInstancePath(nodeId, target.location, basePath),
    );
    options.onChange(nodeId);
  };
  const handlePopState = (): void => { sync(); };
  target.addEventListener('popstate', handlePopState);
  return {
    current,
    sync,
    open(nodeId) {
      const path = buildInstancePath(nodeId, target.location, basePath);
      if (current() === null) {
        target.history.pushState(routeState(target.history.state, true), '', path);
      } else if (current() !== nodeId) {
        target.history.replaceState(target.history.state, '', path);
      }
      options.onChange(nodeId);
    },
    replace,
    close() {
      if (current() === null) return;
      const state = target.history.state;
      if (state !== null && typeof state === 'object'
        && (state as Record<string, unknown>).paneDetail === true) {
        target.history.back();
      } else {
        replace(null);
      }
    },
    dispose() {
      target.removeEventListener('popstate', handlePopState);
    },
  };
}

function legacyCopyText(text: string, target: Window, host?: HTMLElement | null): boolean {
  const previousFocus = target.document.activeElement;
  const field = target.document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.tabIndex = -1;
  field.style.cssText = 'position:fixed;top:0;left:0;font-size:16px;opacity:0;pointer-events:none;';
  (host ?? target.document.body).append(field);
  try {
    field.focus({ preventScroll: true });
    field.select();
    field.setSelectionRange(0, text.length);
    return target.document.execCommand('copy');
  } finally {
    field.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
  }
}

export async function copyInstanceLink(
  nodeId: string,
  options: CopyInstanceLinkOptions = {},
): Promise<boolean> {
  const target = options.target ?? window;
  const basePath = options.basePath ?? '/';
  const url = parseInstancePath(target.location.pathname, basePath) === null
    ? new URL(buildInstancePath(nodeId, target.location, basePath), target.location.origin).href
    : target.location.href;
  if (target.navigator.clipboard?.writeText) {
    try {
      await target.navigator.clipboard.writeText(url);
      return true;
    } catch {
      if (options.isCurrent && !options.isCurrent()) return false;
    }
  }
  return legacyCopyText(url, target, options.host);
}
