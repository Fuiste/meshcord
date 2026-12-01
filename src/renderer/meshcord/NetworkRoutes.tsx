import { lazy, useMemo, useState } from 'react';

import { useContactGroups } from '../hooks/useContactGroups';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { getAppSettingsRaw } from '../lib/appSettingsStorage';
import { resolveMeshcoreDestinationPubKeyHexSync } from '../lib/meshcore/meshcoreDestinationPubKey';
import { isMeshcoreDmExcludedHwModel } from '../lib/meshcoreUtils';
import { parseStoredJson } from '../lib/parseStoredJson';
import {
  asOurPosition,
  asTraceRouteResultsMap,
  traceRouteHopLabels,
} from '../lib/protocolRuntimeAdapters';
import { MESHCORE_CAPABILITIES } from '../lib/radio/BaseRadioProvider';
import type { TabSlotId } from '../lib/tabSlotIds';
import { useFriendsStore } from '../stores/friendsStore';
import { useMapTraceRouteStore } from '../stores/mapTraceRouteStore';
import { useMapViewportStore } from '../stores/mapViewportStore';
import { useNodeStore } from '../stores/nodeStore';
import { usePositionHistoryStore } from '../stores/positionHistoryStore';
import { useTemperatureUnitStore } from '../stores/temperatureUnitStore';
import type { MeshcordSession } from './session';

const NodeListPanel = lazy(() => import('../components/NodeListPanel'));
const ContactGroupsModal = lazy(() => import('../components/ContactGroupsModal'));
const NodeDetailModal = lazy(() => import('../components/NodeDetailModal'));
const MapPanel = lazy(() => import('../components/MapPanel'));

export interface ContactSelection {
  id: number;
  identity: string | null;
  key?: string;
  fromMap?: boolean;
}
interface NetworkProps {
  session: MeshcordSession;
  slot: TabSlotId;
  contact: ContactSelection | null;
  selectContact: (contact: ContactSelection | null) => void;
}
export function NetworkRoutes({ session, slot, contact, selectContact }: NetworkProps) {
  const { runtime, identity, nodes, navigate } = session;
  const self = runtime.selfNodeId;
  const groups = useContactGroups(self, MESHCORE_CAPABILITIES.defaultContactsGroupFilterId);
  const [manage, setManage] = useState(false);
  const wide = useMediaQuery('(min-width: 1280px)');
  const isMap = slot === 'Map',
    isList = slot === 'Nodes';
  const useFahrenheit = useTemperatureUnitStore((s) => s.useFahrenheit);
  const records = useNodeStore((s) => (identity ? s.nodes[identity] : undefined));
  const keyOf = (id: number) =>
    resolveMeshcoreDestinationPubKeyHexSync(id, {
      storePublicKey: records?.[id]?.publicKey,
      storePublicKeyHex: records?.[id]?.publicKeyHex,
      meshNodePublicKeyHex: nodes.get(id)?.public_key_hex,
    });
  const pick = (id: number, fromMap = false) => {
    selectContact({ id, identity, key: keyOf(id) ?? undefined, fromMap });
  };
  const node =
    contact?.identity === identity && (!contact.key || keyOf(contact.id) === contact.key)
      ? nodes.get(contact.id)
      : undefined;
  const id = node?.node_id;
  const friends = useFriendsStore((s) => (identity ? s.byIdentity[identity] : undefined));
  const positionHistory = usePositionHistoryStore((s) => s.history);
  const pane = !!node && wide && (isList || isMap);
  const showOnMap = (id: number, lat: number, lon: number) => {
    useMapViewportStore.getState().requestFocus({ nodeId: id, lat, lon });
    navigate('Map');
    pick(id, true);
  };
  const settings =
    parseStoredJson<Record<string, unknown>>(getAppSettingsRaw(), 'meshcord network settings') ??
    {};
  const locationFilter = {
    enabled: !!settings.distanceFilterEnabled,
    maxDistance: Number(settings.distanceFilterMax) || 500,
    unit: settings.distanceUnit === 'km' ? ('km' as const) : ('miles' as const),
    hideMqttOnly: !!settings.filterMqttOnly,
  };
  const traces = useMemo(
    () => asTraceRouteResultsMap(runtime.traceRouteResults),
    [runtime.traceRouteResults],
  );
  const traceHops =
    id === undefined
      ? undefined
      : traceRouteHopLabels(traces.get(id), self, runtime.getFullNodeLabel);
  const detail = node && id != null && (
    <NodeDetailModal
      key={String(identity) + ':' + String(id)}
      node={node}
      nodes={nodes}
      onClose={() => {
        selectContact(null);
      }}
      variant={pane ? 'pane' : 'modal'}
      protocol="meshcore"
      isConnected={session.operational}
      radioConnected={session.operational}
      mqttConnected={runtime.mqttStatus === 'connected'}
      homeNode={nodes.get(self)}
      onMessageNode={
        id !== self && !isMeshcoreDmExcludedHwModel(node.hw_model) ? session.openDm : undefined
      }
      onOpenRoom={node.hw_model === 'Room' ? session.openRoom : undefined}
      isFriend={!!friends?.includes(id)}
      onToggleFriend={
        id !== self && !isMeshcoreDmExcludedHwModel(node.hw_model)
          ? (peer, next) => {
              if (identity) {
                const store = useFriendsStore.getState();
                if (next) store.addFriend(identity, peer);
                else store.removeFriend(identity, peer);
              }
            }
          : undefined
      }
      onDeleteNode={runtime.deleteNode}
      onToggleFavorite={runtime.setNodeFavorited}
      onForgetContactAdvert={runtime.forgetContactAdvert}
      onOpenInNetwork={
        isMap && contact?.key
          ? () => {
              navigate('Nodes');
              pick(id, true);
            }
          : undefined
      }
      passiveSelection={contact?.fromMap}
      onShowOnMap={showOnMap}
      positionHistory={positionHistory}
      meshcoreRemoteCli={
        runtime.companionCli.available
          ? {
              remote: runtime.companionRemote,
              history: runtime.meshcoreCliHistories.get(id) ?? [],
              onClearHistory: runtime.clearCliHistory,
            }
          : undefined
      }
      meshcoreTelemetryPush={runtime.companionCli.available ? runtime.telemetryPush : undefined}
      onExportContact={runtime.exportContact}
      onShareContact={runtime.shareContact}
      onRequestPosition={runtime.requestPosition}
      onTraceRoute={runtime.traceRoute}
      traceRouteHops={traceHops}
      onShowTraceRouteOnMap={(peer) => {
        const trace = traces.get(peer);
        if (!trace) return;
        useMapTraceRouteStore.getState().setRoute([self, ...trace.route, trace.from], traceHops, {
          protocol: 'meshcore',
          identityId: identity,
        });
        navigate('Map');
        selectContact(null);
      }}
      meshcoreTraceResult={runtime.meshcoreTraceResults.get(id)}
      meshcorePingError={runtime.meshcorePingErrors.get(id)}
      meshcoreRepeaterStatus={runtime.meshcoreNodeStatus.get(id)}
      meshcoreStatusError={runtime.meshcoreStatusErrors.get(id)}
      onRequestRepeaterStatus={runtime.requestRepeaterStatus}
      meshcoreNodeTelemetry={runtime.meshcoreNodeTelemetry.get(id)}
      meshcoreTelemetryError={runtime.meshcoreTelemetryErrors.get(id)}
      onRequestTelemetry={runtime.requestTelemetry}
      meshcoreNeighbors={runtime.meshcoreNeighbors.get(id)}
      meshcoreNeighborError={runtime.meshcoreNeighborErrors.get(id)}
      onRequestNeighbors={runtime.requestNeighbors}
      meshcoreOwnerInfo={runtime.meshcoreOwnerInfo.get(id)}
      onRequestMeshcoreOwnerInfo={runtime.requestNodeOwnerInfo}
      meshcoreAnonBasic={runtime.meshcoreAnonBasic.get(id)}
      onRequestMeshcoreAnonBasic={runtime.requestNodeAnonBasic}
      meshcoreLocalStats={self === id ? runtime.meshcoreLocalStats : null}
      meshcoreManufacturerModel={runtime.state.manufacturerModel}
      useFahrenheit={useFahrenheit}
    />
  );
  return (
    <>
      <div
        className={
          pane
            ? 'grid h-full min-h-0 grid-cols-[minmax(0,1fr)_minmax(340px,400px)] gap-4'
            : 'h-full min-h-0 min-w-0'
        }
        hidden={!isMap && !isList}
      >
        {isList && (
          <NodeListPanel
            nodes={nodes}
            myNodeNum={self}
            active
            onNodeClick={(n) => {
              pick(n.node_id);
            }}
            selectedNodeId={pane ? id : null}
            revealNodeId={contact?.fromMap ? id : null}
            mode="meshcore"
            mqttConnected={runtime.mqttStatus === 'connected'}
            radioConnected={session.operational}
            locationFilter={locationFilter}
            onToggleFavorite={runtime.setNodeFavorited}
            groups={groups.groups}
            selectedGroupId={groups.selectedGroupId}
            onGroupChange={groups.setSelectedGroupId}
            onManageGroups={() => {
              setManage(true);
            }}
            groupMemberIds={groups.groupMemberIds}
            contactGroupsEnabled
            onImportContacts={runtime.importContacts}
            onImportContactFromQr={runtime.importContactFromQr}
            meshcoreShowRefreshControl={
              localStorage.getItem('mesh-client:meshcoreContactsShowRefreshControl') === 'true'
            }
            onRefreshContacts={runtime.refreshContacts}
            meshcoreShowPublicKeys={
              localStorage.getItem('mesh-client:meshcoreContactsShowPublicKeys') === 'true'
            }
            meshcorePublicKeyHexByNodeId={runtime.meshcorePubKeyHexByNodeId}
            onOffloadContactsFromRadio={runtime.offloadContactsFromRadio}
            onShowOnMap={showOnMap}
          />
        )}
        {isMap && (
          <MapPanel
            protocol="meshcore"
            active
            isCurrentProtocol
            nodes={nodes}
            myNodeNum={self}
            locationFilter={locationFilter}
            ourPosition={asOurPosition(runtime.ourPosition)}
            onLocateMe={async () => {
              const p = await runtime.refreshOurPosition();
              return p ? { lat: p.lat, lon: p.lon } : null;
            }}
            meshcorePackets={runtime.rawPackets}
            onNodeClick={(id) => {
              pick(id, true);
            }}
            onForecastSenderClick={(_, id) => {
              pick(id, true);
            }}
            onLiveWindowNodeClick={(id) => {
              pick(id, true);
            }}
            useFahrenheit={useFahrenheit}
          />
        )}
        {pane && detail}
      </div>
      {!pane && detail}
      {manage && (
        <ContactGroupsModal
          protocol="meshcore"
          groups={groups.groups}
          contacts={nodes}
          selfNodeId={self}
          onClose={() => {
            setManage(false);
          }}
          onCreate={groups.createGroup}
          onRename={groups.updateGroup}
          onDelete={groups.deleteGroup}
          onAddMember={groups.addMember}
          onRemoveMember={groups.removeMember}
          onLoadMembers={groups.loadMembers}
          memberIds={groups.groupMemberIds}
        />
      )}
    </>
  );
}
