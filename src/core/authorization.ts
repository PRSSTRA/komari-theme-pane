import { login } from './komari';
import type { NormalizedNode } from './types';

export function createAuthorization(
  generation: () => number,
  authorized: () => boolean,
  refresh: () => Promise<boolean> | undefined,
) {
  type Confirmation = 'success' | 'protocol_error' | 'server_error' | null;
  let pending: { version: number; result: Promise<Confirmation> } | undefined;

  async function publish(version: number): Promise<Confirmation> {
    let status: Confirmation = 'server_error';
    try { status = await refresh() ? 'success' : 'protocol_error'; } catch { /* report via status */ }
    if (version !== generation()) return null;
    pending = undefined;
    return status;
  }

  function confirmAuthorization() {
    const version = generation();
    if (pending?.version !== version) pending = { version, result: publish(version) };
    return pending.result;
  }

  async function authenticateSession(credentials: Parameters<typeof login>[0]) {
    const version = generation();
    const result = await login(credentials);
    if (version !== generation()) return { status: null };
    if (result.status !== 'success' || authorized()) return result;
    const status = await confirmAuthorization();
    return { status: version === generation() ? status : null };
  }

  return { authenticateSession, confirmAuthorization };
}

function redactBilling(node: NormalizedNode): NormalizedNode {
  if (!node.price && !node.billingAmount && node.expireDays === null && !node.expiredDate
    && node.billingCycleDays === 0 && !node.autoRenewal) return node;
  return {
    ...node, price: '', billingAmount: '', billingCycleDays: 0, autoRenewal: false,
    expiredDate: '', expireDays: null,
  };
}

export function authorizedNodes(nodes: readonly NormalizedNode[], loggedIn: boolean, locked: boolean): readonly NormalizedNode[] {
  if (locked) return [];
  return loggedIn || !nodes.some((node) => redactBilling(node) !== node) ? nodes : nodes.map(redactBilling);
}
