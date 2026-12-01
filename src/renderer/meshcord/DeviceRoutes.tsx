import { lazy, useCallback, useState } from 'react';

import { DeviceFirmwareNotifier } from '../components/FirmwareUpdateNotifier';
import { useMeshcorePanelActions } from '../hooks/useMeshcorePanelActions';
import { type FirmwareCheckResult, MESHCORE_FIRMWARE_RELEASES_URL } from '../lib/firmwareCheck';
import { buildDetectedFlashDevice } from '../lib/flasher/deviceFirmwareBoards';
import { MESHCORE_CAPABILITIES } from '../lib/radio/BaseRadioProvider';
import type { TabSlotId } from '../lib/tabSlotIds';
import type { ConnectionType, MeshProtocol } from '../lib/types';
import { useTemperatureUnitStore } from '../stores/temperatureUnitStore';
import { MeshcordRadioSettings } from './MeshcordRadioSettings';
import type { MeshcordSession } from './session';

const AdminPanel = lazy(() => import('../components/AdminPanel'));
const ConnectionPanel = lazy(() => import('../components/ConnectionPanel'));
const RepeatersPanel = lazy(() => import('../components/RepeatersPanel'));
const SecurityPanel = lazy(() => import('../components/SecurityPanel'));
const TelemetryPanel = lazy(() => import('../components/TelemetryPanel'));

function CompanionConnection({ session }: { session: MeshcordSession }) {
  const { runtime } = session;
  const [firmware, setFirmware] = useState<FirmwareCheckResult>({ phase: 'idle' });
  const onFirmware = useCallback((_protocol: MeshProtocol, result: FirmwareCheckResult) => {
    setFirmware(result);
  }, []);
  return (
    <>
      <DeviceFirmwareNotifier
        activeProtocol="meshcore"
        activeState={runtime.state}
        activeCapabilities={MESHCORE_CAPABILITIES}
        onResult={onFirmware}
      />
      <ConnectionPanel
        protocol="meshcore"
        state={runtime.state}
        onConnect={(type, host, peer) => {
          if (type === 'udp') throw new Error('MeshCore companion transport does not support UDP');
          return runtime.connect(type === 'http' ? 'tcp' : type, host, peer);
        }}
        onAutoConnect={(
          type: ConnectionType,
          host?: string,
          port?: string | null,
          peer?: string,
        ) => {
          if (type === 'udp') throw new Error('MeshCore companion transport does not support UDP');
          return runtime.connectAutomatic(type === 'tcp' ? 'http' : type, host, port, peer);
        }}
        onDisconnect={runtime.disconnect}
        mqttStatus={runtime.mqttStatus}
        mqttConnectionLoss={runtime.mqttConnectionLoss}
        myNodeLabel={
          runtime.state.myNodeNum > 0
            ? runtime.getPickerStyleNodeLabel(runtime.state.myNodeNum)
            : undefined
        }
        ensureMeshcoreMqttIdentity={runtime.ensureMeshcoreMqttIdentity}
        firmwareCheckState={firmware}
        onOpenFirmwareReleases={() => {
          void window.electronAPI.update.openReleases(
            firmware.releaseUrl ?? MESHCORE_FIRMWARE_RELEASES_URL,
          );
        }}
      />
    </>
  );
}

export function DeviceRoutes({
  session,
  slot,
  focusPeer,
  onFocusConsumed,
}: {
  session: MeshcordSession;
  slot: TabSlotId;
  focusPeer?: number | null;
  onFocusConsumed?: () => void;
}) {
  const { runtime, identity, operational, nodes } = session;
  const actions = useMeshcorePanelActions(runtime);
  const fahrenheit = useTemperatureUnitStore((state) => state.useFahrenheit);
  const toggleFahrenheit = useTemperatureUnitStore((state) => state.toggleUseFahrenheit);
  const self = runtime.selfInfo;
  switch (slot) {
    case 'Connection':
      return <CompanionConnection session={session} />;
    case 'Radio':
      return <MeshcordRadioSettings session={session} actions={actions} />;
    case 'Modules':
      return (
        <RepeatersPanel
          key={identity}
          nodes={nodes}
          isConnected={operational}
          meshcoreNodeStatus={runtime.meshcoreNodeStatus}
          meshcoreStatusErrors={runtime.meshcoreStatusErrors}
          meshcoreTraceResults={runtime.meshcoreTraceResults}
          meshcorePingErrors={runtime.meshcorePingErrors}
          meshcoreCanPingTrace={runtime.meshcoreCanPingTrace}
          onRequestRepeaterStatus={actions.requestRepeaterStatus}
          onPing={actions.traceRoute}
          onDeleteRepeater={actions.deleteNode}
          onRequestNeighbors={actions.requestNeighbors}
          meshcoreNeighbors={runtime.meshcoreNeighbors}
          meshcoreNeighborErrors={runtime.meshcoreNeighborErrors}
          onRequestTelemetry={actions.requestTelemetry}
          meshcoreTelemetry={runtime.meshcoreNodeTelemetry}
          meshcoreTelemetryErrors={runtime.meshcoreTelemetryErrors}
          onSelectRepeater={(node) => {
            session.openNode(node.node_id);
          }}
          onSendCliCommand={actions.sendRepeaterCliCommand}
          resolveCliHopsAway={runtime.repeaterAdminRouting.resolveHopsAway}
          meshcoreCliHistories={runtime.meshcoreCliHistories}
          meshcoreCliErrors={runtime.meshcoreCliErrors}
          onClearCliHistory={actions.clearCliHistory}
          onToggleFavorite={actions.setNodeFavorited}
          meshcoreRepeaterRpcPending={runtime.meshcoreRepeaterRpcPending}
          onOpenRoom={session.openRoom}
          pendingFocusNodeId={focusPeer}
          onPendingFocusConsumed={onFocusConsumed}
        />
      );
    case 'Admin':
      return (
        <AdminPanel
          capabilities={MESHCORE_CAPABILITIES}
          isConnected={operational}
          onReboot={actions.reboot}
          onShutdown={actions.shutdown}
          onFactoryReset={actions.factoryReset}
          onResetNodeDb={actions.resetNodeDb}
          firmwareFlashDevice={buildDetectedFlashDevice('meshcore', {
            isConnected: operational,
            state: runtime.state,
          })}
        />
      );
    case 'Security':
      return (
        <SecurityPanel
          protocol="meshcore"
          isConnected={operational}
          securityConfig={null}
          onSetConfig={actions.setConfig}
          onCommit={actions.commitConfig}
          localNodeNum={runtime.state.myNodeNum}
          localNodeLabel={self?.name}
          meshcorePublicKey={self?.publicKey}
          meshcoreNodeId={runtime.state.myNodeNum}
          onSignData={actions.signData}
          onExportPrivateKey={actions.exportPrivateKey}
          onImportPrivateKey={actions.importPrivateKey}
        />
      );
    case 'Telemetry':
      return (
        <TelemetryPanel
          telemetry={runtime.telemetry}
          signalTelemetry={runtime.signalTelemetry}
          environmentTelemetry={runtime.environmentTelemetry}
          useFahrenheit={fahrenheit}
          onToggleFahrenheit={toggleFahrenheit}
          onRefresh={actions.requestRefresh}
          isConnected={operational}
          capabilities={MESHCORE_CAPABILITIES}
          myNodeNum={runtime.state.myNodeNum}
          nodesById={nodes}
          onRequestSensorTelemetry={actions.requestTelemetry}
          meshcorePacketStats={runtime.meshcoreLocalStats}
        />
      );
    default:
      return null;
  }
}
