import { useRef } from 'preact/hooks';
import type { LangCode, LiveNetworkFrame, NormalizedNode, ResolvedTheme } from '../../core/types';
import { NetworkAtlasPanel } from '../overview/NetworkAtlasPanel';

export interface DetailLiveNetCardProps {
  readonly active: boolean;
  readonly node: NormalizedNode;
  readonly frames: readonly LiveNetworkFrame[];
  readonly theme: ResolvedTheme;
  readonly lang: LangCode;
  readonly keepBootstrapHeight?: boolean;
}

export function DetailLiveNetCard({
  active,
  node,
  frames,
  theme,
  lang,
  keepBootstrapHeight,
}: DetailLiveNetCardProps) {
  const latestRef = useRef(frames.at(-1)?.byNode.get(node.uuid));
  if (active) latestRef.current = frames.at(-1)?.byNode.get(node.uuid);
  const upRate = node.online ? (latestRef.current?.up ?? node.netOut) : 0;
  const downRate = node.online ? (latestRef.current?.down ?? node.netIn) : 0;

  return (
    <NetworkAtlasPanel
      mode="detail"
      active={active}
      keepBootstrapHeight={keepBootstrapHeight}
      nodeId={node.uuid}
      upRate={upRate}
      downRate={downRate}
      totalUpGB={node.totalUpGB}
      totalDownGB={node.totalDownGB}
      hasNodes
      frames={frames}
      theme={theme}
      lang={lang}
    />
  );
}

export default DetailLiveNetCard;
