import { Effect } from 'effect';
import { useCallback, useEffect, useMemo, useRef } from 'react';

import type { ChatOutboxSendFn } from '../hooks/useChatOutbox';
import { useConnectionView } from '../hooks/useConnectionView';
import { useDiagnosticSeverityAlerts } from '../hooks/useDiagnosticSeverityAlerts';
import {
  isChatOutboxSendAvailable,
  useEmergencyOutboxDrain,
} from '../hooks/useEmergencyOutboxDrain';
import { useMecpAlertWatcher } from '../hooks/useMecpAlertWatcher';
import { useMessages } from '../hooks/useMessages';
import { useNodeStatusNotifier } from '../hooks/useNodeStatusNotifier';
import { useOperationalAlerts, useOperationalAlertSettings } from '../hooks/useOperationalAlerts';
import { useScheduledBroadcastScheduler } from '../hooks/useScheduledBroadcastScheduler';
import { useSendMessage } from '../hooks/useSendMessage';
import { useTakContacts } from '../hooks/useTakContacts';
import { useTakInboundChat } from '../hooks/useTakInboundChat';
import { useTakNodeReplicator } from '../hooks/useTakNodeReplicator';
import { useTakRemoteStatus } from '../hooks/useTakRemoteRelay';
import { useTakServer } from '../hooks/useTakServer';
import { useUnseenEmergencyAlerts } from '../hooks/useUnseenEmergencyAlerts';
import { startAutoResend } from '../lib/autoResend/autoResendController';
import { connectionDriver } from '../lib/drivers/ConnectionDriver';
import { hydrateLoraBlocklists } from '../lib/loraBlocklist';
import { meshcordHistoryForRadio, meshcordHistoryOwner } from '../lib/meshcordHistory';
import { currentMeshcordRadioScope } from '../lib/meshcordRadioScope';
import { isMeshcoreTcpOpenHopDeadAccepted } from '../lib/meshcore/meshcoreTcpInitBurst';
import { useRadioProvider } from '../lib/radio/providerFactory';
import type { MeshNode } from '../lib/types';
import { useMeshcordOperatorSettings } from './operatorSettings';
import type { MeshcordSession } from './session';
import { useMeshcordReadScope } from './useMeshcordReadScope';
import { useMeshcordSelf } from './useMeshcordSelf';
import { useMeshcordStartup } from './useMeshcordStartup';

const noNodes = new Map<number, MeshNode>();
const noChannels: never[] = [];

export function useMeshcordSend(session: MeshcordSession) {
  const send = useSendMessage(session.identity);
  const connection = useConnectionView(session.identity);
  const available = isChatOutboxSendAvailable('meshcore', connection);
  const sendFn = useCallback<ChatOutboxSendFn>(
    (text, channel, peer, reply) =>
      send(text, channel, peer, reply == null ? undefined : String(reply)),
    [send],
  );
  return { send, sendFn, available };
}

function useScheduledAdvert(session: MeshcordSession) {
  const { identity, operational, runtime } = session;
  const { advertHours, zeroHopAdvert } = useMeshcordOperatorSettings();
  const sentOn = useRef<string | null>(null);
  const send = zeroHopAdvert ? runtime.sendZeroHopAdvert : runtime.sendAdvert;
  useEffect(() => {
    if (
      !identity ||
      !operational ||
      !Number.isFinite(advertHours) ||
      advertHours <= 0 ||
      !connectionDriver.getHandle(identity)
    )
      return;
    const advertise = () => {
      if (isMeshcoreTcpOpenHopDeadAccepted() || !connectionDriver.getHandle(identity)) return;
      void send().catch((error: unknown) => {
        Effect.runSync(Effect.logWarning('Scheduled MeshCore advertisement failed', error));
      });
    };
    if (sentOn.current !== identity) {
      sentOn.current = identity;
      advertise();
    }
    const timer = setInterval(advertise, advertHours * 3_600_000);
    return () => {
      clearInterval(timer);
    };
  }, [advertHours, identity, operational, send]);
}

export function MeshcordOperations({ session }: { session: MeshcordSession }) {
  useMeshcordStartup();
  const { identity, runtime, nodes } = session;
  const { send, sendFn, available } = useMeshcordSend(session);
  const drains = useMemo(
    () => [
      {
        protocol: 'meshcore' as const,
        isSendAvailable: available,
        sendFn,
        connectedIdentityId: identity,
      },
    ],
    [available, sendFn, identity],
  );
  useEmergencyOutboxDrain({ drains });
  useScheduledBroadcastScheduler({ sendRoomPost: runtime.sendRoomPost });
  useScheduledAdvert(session);
  useEffect(
    () =>
      startAutoResend(
        (_protocol, args) =>
          send(args.text, args.channelIndex, args.destination, args.replyTo, args.retryOfStoreId),
        (owner) => (owner === identity ? 'meshcore' : null),
        currentMeshcordRadioScope,
      ),
    [identity, send],
  );
  useEffect(() => {
    void hydrateLoraBlocklists();
  }, []);

  const raw = useMessages(identity);
  const owner = meshcordHistoryOwner(useMeshcordReadScope(identity));
  const records = useMemo(() => meshcordHistoryForRadio(raw, owner), [raw, owner]);
  const self = useMeshcordSelf(session);
  const incidentFeed = useMemo(
    () => ({
      protocol: 'meshcore' as const,
      messages: records,
      ownNodeIds: self.ids,
      ownSenderId: self.radio,
      resolveLastKnown: (sender: string) => {
        const node =
          nodes.get(Number(sender)) ??
          [...nodes.values()].find(
            (candidate) => candidate.public_key_hex?.toLowerCase() === sender.toLowerCase(),
          );
        if (
          node?.latitude == null ||
          node.longitude == null ||
          !Number.isFinite(node.latitude) ||
          !Number.isFinite(node.longitude)
        )
          return null;
        return { lat: node.latitude, lon: node.longitude };
      },
    }),
    [nodes, records, self],
  );
  useMecpAlertWatcher(incidentFeed);
  const settings = useOperationalAlertSettings();
  const capabilities = useRadioProvider('meshcore');
  const links = useMemo(
    () => [
      {
        key: 'meshcore',
        label: 'meshcore',
        status: runtime.state.status,
        connectionLoss: runtime.state.connectionLoss,
      },
    ],
    [runtime.state.status, runtime.state.connectionLoss],
  );
  useOperationalAlerts({ nodes, capabilities, links, settings });
  useDiagnosticSeverityAlerts({ protocol: 'meshcore', settings });
  useUnseenEmergencyAlerts(settings.mecpStandingAlertEnabled, settings.mecpRepeatAlertMinutes);
  useNodeStatusNotifier(nodes, capabilities, {
    silenceThresholdMinutes: settings.nodeSilenceAlertMinutes,
  });

  const { status } = useTakServer();
  const remote = useTakRemoteStatus();
  useTakContacts();
  useTakInboundChat({
    meshcore: { identityId: identity, channels: runtime.channels },
    meshtastic: { identityId: null, channelConfigs: noChannels },
  });
  const feeds = useMemo(
    () => ({ meshcore: nodes, meshtastic: noNodes, reticulum: noNodes, meshcom: noNodes }),
    [nodes],
  );
  useTakNodeReplicator({
    active: status.running || remote.state !== 'disconnected',
    nodesByProtocol: feeds,
    reticulumSelf: null,
  });
  return null;
}
