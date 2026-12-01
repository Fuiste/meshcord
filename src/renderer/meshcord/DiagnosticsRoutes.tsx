import { lazy, useEffect, useMemo } from 'react';

import { hexToBytesExact } from '../../shared/hexBytes';
import { getAppSettingsRaw } from '../lib/appSettingsStorage';
import { nodeLabelForRawPacket } from '../lib/nodeLongNameOrHex';
import { parseStoredJson } from '../lib/parseStoredJson';
import { asOurPosition, asTraceRouteResultsMap } from '../lib/protocolRuntimeAdapters';
import { MESHCORE_CAPABILITIES } from '../lib/radio/BaseRadioProvider';
import type { TabSlotId } from '../lib/tabSlotIds';
import { useDiagnosticsStore } from '../stores/diagnosticsStore';
import type { MeshcordSession } from './session';

const DiagnosticsPanel = lazy(() => import('../components/DiagnosticsPanel'));
const PacketDistributionPanel = lazy(() => import('../components/PacketDistributionPanel'));
const PeerGraphPanel = lazy(() => import('../components/PeerGraphPanel'));
const RawPacketLogPanel = lazy(() => import('../components/RawPacketLogPanel'));
const RFHistogramsPanel = lazy(() => import('../components/RFHistogramsPanel'));

export function DiagnosticsRoutes({
  session,
  slot,
}: {
  session: MeshcordSession;
  slot: TabSlotId;
}) {
  const { runtime, nodes, operational, openNode } = session;
  const self = runtime.selfNodeId;
  const label = (id: number) => nodeLabelForRawPacket(nodes.get(id), id, 'meshcore');
  const keys = useMemo(() => {
    const index = new Map<number, Uint8Array>();
    for (const [id, node] of nodes) {
      const key = hexToBytesExact(node.public_key_hex ?? '', 32);
      if (key) index.set(id, key);
    }
    if (runtime.selfInfo?.publicKey) index.set(self, runtime.selfInfo.publicKey);
    return index;
  }, [nodes, runtime.selfInfo, self]);
  const candidates = useMemo(
    () =>
      Array.from(nodes.values(), (n) => ({ node_id: n.node_id, last_heard: n.last_heard ?? 0 })),
    [nodes],
  );
  const mode = useDiagnosticsStore((s) => s.envMode),
    ignoreMqtt = useDiagnosticsStore((s) => s.ignoreMqttEnabled),
    reference = useDiagnosticsStore((s) => s.ourPositionReference);
  useEffect(() => {
    if (slot === 'Diagnostics')
      useDiagnosticsStore.getState().runReanalysis(() => nodes, self, MESHCORE_CAPABILITIES);
  }, [slot, nodes, self, mode, ignoreMqtt, reference]);
  switch (slot) {
    case 'Diagnostics':
      return (
        <DiagnosticsPanel
          protocol="meshcore"
          capabilities={MESHCORE_CAPABILITIES}
          nodes={nodes}
          meshcoreNodes={nodes}
          myNodeNum={self}
          onTraceRoute={runtime.traceRoute}
          isConnected={operational}
          traceRouteResults={asTraceRouteResultsMap(runtime.traceRouteResults)}
          getFullNodeLabel={runtime.getFullNodeLabel}
          ourPosition={asOurPosition(runtime.ourPosition)}
          onLocationChanged={() => {
            void runtime.refreshOurPosition();
          }}
          onNodeClick={(n) => {
            openNode(n.node_id);
          }}
        />
      );
    case 'Stats':
      return (
        <PacketDistributionPanel
          variant="meshcore"
          packets={runtime.rawPackets}
          getNodeLabel={label}
        />
      );
    case 'Sniffer':
      return (
        <RawPacketLogPanel
          variant="meshcore"
          packets={runtime.rawPackets}
          onClear={runtime.clearRawPackets}
          getNodeLabel={label}
          getNodeHwModel={(id) => nodes.get(id)?.hw_model}
          pubKeyByNodeId={keys}
          pathCandidates={candidates}
          onNodeClick={openNode}
          onPing={runtime.traceRoute}
          floodScopeHashtag={
            parseStoredJson<{ meshcoreFloodScopeHashtag?: string }>(
              getAppSettingsRaw(),
              'meshcord flood scope',
            )?.meshcoreFloodScopeHashtag
          }
        />
      );
    case 'RF':
      return <RFHistogramsPanel nodes={nodes} myNodeId={self} />;
    case 'Graph':
      return (
        <PeerGraphPanel
          protocol="meshcore"
          nodes={nodes}
          myNodeId={self}
          hopLimitMax={MESHCORE_CAPABILITIES.hopLimitRange[1]}
          onNodeClick={openNode}
        />
      );
    default:
      return null;
  }
}
