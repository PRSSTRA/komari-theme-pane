import { useEffect } from 'preact/hooks';
import {
  effectiveSettings,
  filteredNodes,
  lang,
  liveNetworkFrames,
  mobileAppMode,
  nodes,
  openDetail,
  resolvedTheme,
} from '../../core/store';
import type { MapOverlapMode } from '../../core/types';
import { NetworkPanel } from './NetworkPanel';
import { WorldMapPanel } from './WorldMapPanel';

export interface OverviewSectionProps {
  readonly overlapMode?: MapOverlapMode;
  readonly onOpenDetail?: (nodeId: string, trigger: HTMLElement) => void;
}

export function OverviewSection({
  overlapMode = 'cluster',
  onOpenDetail,
}: OverviewSectionProps) {
  const settings = effectiveSettings.value;
  const currentNodes = nodes.value;
  const currentLang = lang.value;
  const showMap = settings.show_world_map;
  const showSummary = settings.show_summary_bar;
  const openNode = onOpenDetail ?? ((nodeId: string) => { openDetail(nodeId); });

  useEffect(() => {
    const stage = document.getElementById('sg-stage');
    if (!stage) return;
    const previous = stage.getAttribute('data-overview-carousel');
    stage.setAttribute('data-overview-carousel', 'false');
    return () => {
      if (previous === null) stage.removeAttribute('data-overview-carousel');
      else stage.setAttribute('data-overview-carousel', previous);
    };
  }, []);

  if (showMap) {
    return (
      <section
        id="overview-hero"
        data-overview-layout="atlas"
        class="sg-atlas-hero relative z-20 w-full"
      >
        <div class="sg-atlas-map-stage relative w-full">
          <WorldMapPanel
            nodes={currentNodes}
            filteredNodeIds={new Set(filteredNodes.value.map((node) => node.uuid))}
            overlapMode={overlapMode}
            theme={resolvedTheme.value}
            lang={currentLang}
            viewportMode="atlas"
            underNavbar
            hasBottomOverlay={showSummary}
            showClock={settings.show_map_clock}
            showSolarTerminator={settings.show_solar_terminator}
            mobileAppMode={mobileAppMode.value}
            onSelectNode={openNode}
          />
        </div>
        {showSummary && (
          <div class="sg-atlas-network-dock">
            <NetworkPanel
              nodes={currentNodes}
              frames={liveNetworkFrames.value}
              theme={resolvedTheme.value}
              lang={currentLang}
              variant="atlas"
            />
          </div>
        )}
      </section>
    );
  }

  if (showSummary) {
    return (
      <section
        id="overview-hero"
        data-overview-layout="network"
        class="sg-atlas-hero sg-net-hero-section relative z-20 w-full"
      >
        <NetworkPanel
          nodes={currentNodes}
          frames={liveNetworkFrames.value}
          theme={resolvedTheme.value}
          lang={currentLang}
          variant="hero"
        />
      </section>
    );
  }

  return <section id="overview-hero" data-overview-layout="cards" class="hidden" />;
}
