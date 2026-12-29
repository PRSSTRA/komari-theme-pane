import { sumNetwork } from '../../core/live-network';
import type { LangCode, LiveNetworkFrame, NormalizedNode, ResolvedTheme } from '../../core/types';
import { NetworkAtlasPanel } from './NetworkAtlasPanel';

export interface NetworkPanelProps {
  readonly nodes: readonly NormalizedNode[];
  readonly frames: readonly LiveNetworkFrame[];
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly variant: 'atlas' | 'hero';
}

export function NetworkPanel(props: NetworkPanelProps) {
  const totals = sumNetwork(props.nodes);
  return (
    <NetworkAtlasPanel
      mode={props.variant}
      upRate={totals.up}
      downRate={totals.down}
      totalUpGB={totals.totalUp}
      totalDownGB={totals.totalDown}
      hasNodes={props.nodes.length > 0}
      frames={props.frames}
      theme={props.theme}
      lang={props.lang}
    />
  );
}
