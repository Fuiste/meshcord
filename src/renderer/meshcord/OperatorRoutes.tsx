import { Effect } from 'effect';
import { lazy } from 'react';
import { useTranslation } from 'react-i18next';

import type { TeamContactsPanelProps } from '../components/teamRoster/TeamContactsPanel';
import { useToast } from '../components/Toast';
import { MESHCORE_ROOM_MESSAGE_CHANNEL } from '../hooks/meshcore/meshcoreHookPreamble';
import { withOutboxIdentity } from '../hooks/useChatOutbox';
import { useProtocolDbRefresh } from '../hooks/useDbRefresh';
import { requestChatOutboxDrain } from '../lib/chatOutboxDrain';
import {
  clearPersistedLastReadForProtocol,
  clearPersistedRoomsLastRead,
  removePersistedLastReadForChannel,
} from '../lib/chatPanelProtocolStorage';
import { type EmergencySendDeps, sendTextWithOutboxFallback } from '../lib/emergencySend';
import { ownSenderIdSet, resolveIncidentWithBeaconCancel } from '../lib/mecp/beaconCancel';
import {
  composeIncidentAck,
  incidentAckViewKey,
  incidentNeedsBeaconAck,
  resolveIncidentAckRoute,
} from '../lib/mecp/incidentAck';
import { meshcoreConfiguredChatChannels } from '../lib/meshcoreConfiguredChatChannels';
import { useRadioProvider } from '../lib/radio/providerFactory';
import type { TabSlotId } from '../lib/tabSlotIds';
import { type EmergencyIncident, useIncidentStore } from '../stores/incidentStore';
import { useMeshcordSend } from './MeshcordOperations';
import type { MeshcordSession } from './session';
import { useMeshcordReadScope } from './useMeshcordReadScope';
import { useMeshcordSelf } from './useMeshcordSelf';

export { MeshcordOperations } from './MeshcordOperations';

const AppPanel = lazy(() => import('../components/AppPanel'));
const AppAbout = lazy(async () => ({
  default: (await import('../components/AppAboutSection')).AppAboutSection,
}));
const IncidentPanel = lazy(() => import('../components/incident/IncidentPanel'));
const ScheduledBroadcasts = lazy(
  () => import('../components/scheduledBroadcasts/ScheduledBroadcastsPanel'),
);
const TakServer = lazy(() => import('../components/TakServerPanel'));
const TeamContacts = lazy(() => import('../components/teamRoster/TeamContactsPanel'));
const TeamRoster = lazy(() => import('../components/teamRoster/TeamRosterPanel'));

interface Props {
  session: MeshcordSession;
  slot: TabSlotId;
  logVisible: boolean;
  onLogVisibleChange: (visible: boolean) => void;
}

function TeamRoute({ session, roster }: { session: MeshcordSession; roster: boolean }) {
  const { send, available } = useMeshcordSend(session);
  const Panel = roster ? TeamRoster : TeamContacts;
  const open: TeamContactsPanelProps['onOpenChat'] = (target) => {
    if (target.kind !== 'chat' || target.protocol !== 'meshcore') return;
    if (target.dmPeer != null) session.openDm(target.dmPeer);
    else if (target.channel != null) session.openChannel(target.channel);
  };
  const sendDm: TeamContactsPanelProps['onSendDm'] = (args) => {
    if (!available || args.protocol !== 'meshcore') return false;
    try {
      return send(args.text, 0, args.destination) != null;
    } catch (error) {
      // catch-no-log-ok The Effect logger records the failed send before the panel handles it.
      Effect.runSync(Effect.logWarning('MeshCore team direct message failed', error));
      return false;
    }
  };
  return (
    <Panel
      messagesByProtocol={{
        meshcore: session.messages,
        meshtastic: [],
        reticulum: [],
        meshcom: [],
      }}
      onOpenChat={open}
      onSendDm={sendDm}
    />
  );
}

function IncidentRoute({ session }: { session: MeshcordSession }) {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const { sendFn, available } = useMeshcordSend(session);
  const own = ownSenderIdSet(useMeshcordSelf(session).ids);
  const queue: EmergencySendDeps['queueOutbox'] = async (entry) => {
    if (entry.protocol !== 'meshcore') throw new Error('this incident belongs to another protocol');
    return window.electronAPI.chat.outbox.add(withOutboxIdentity(entry, session.identity));
  };
  async function ack(incident: EmergencyIncident) {
    const store = useIncidentStore.getState();
    store.markSeen(incident.id);
    const route = resolveIncidentAckRoute(incident, 'meshcore', (p) => p === 'reticulum');
    try {
      if (route.protocol !== 'meshcore')
        throw new Error('this incident belongs to another protocol');
      const result = await sendTextWithOutboxFallback(
        composeIncidentAck(incident),
        {
          isSendAvailable: available,
          sendFn,
          protocol: route.protocol,
          viewKey: incidentAckViewKey(incident.id, route),
          channel: route.channel,
          toNode: route.toNode,
          queueOutbox: async (entry) => {
            const row = await queue(entry);
            requestChatOutboxDrain('meshcore');
            return row;
          },
        },
        'normal',
      );
      if (result === 'sent') {
        if (incidentNeedsBeaconAck(incident)) store.confirmBeacon(incident.id);
        else store.recordAck(incident.id, 'local');
      }
      addToast(
        t(result === 'sent' ? 'incidentPanel.ackSent' : 'incidentPanel.ackQueued', {
          sender: incident.senderName,
        }),
        result === 'sent' ? 'success' : 'info',
      );
    } catch (error) {
      // catch-no-log-ok The Effect logger records the cause and the operator receives a toast.
      Effect.runSync(Effect.logWarning('MeshCore incident acknowledgement failed', error));
      addToast(t('incidentPanel.ackFailed'), 'error');
    }
  }
  async function resolve(incident: EmergencyIncident) {
    const result = await resolveIncidentWithBeaconCancel(
      incident,
      own,
      {
        isSendAvailable: (p) => p === 'meshcore' && available,
        sendFn: () => sendFn,
        queueOutbox: queue,
      },
      (p) => p === 'reticulum',
    );
    if (result === 'cancel-sent') addToast(t('incidentPanel.beaconCancelSent'), 'success');
    if (result === 'cancel-queued') addToast(t('incidentPanel.beaconCancelQueued'), 'info');
    if (result === 'cancel-failed') addToast(t('incidentPanel.beaconCancelFailed'), 'error');
  }
  return (
    <IncidentPanel
      ownSenderIds={own}
      onAck={(incident) => {
        void ack(incident);
      }}
      onResolve={(incident) => {
        void resolve(incident);
      }}
    />
  );
}

function SettingsRoute({ session, logVisible, onLogVisibleChange }: Props) {
  const { runtime, nodes, messages, identity } = session;
  const readScope = useMeshcordReadScope(identity);
  const db = useProtocolDbRefresh('meshcore', identity);
  return (
    <>
      <AppPanel
        protocol="meshcore"
        nodes={nodes}
        nodeCount={nodes.size}
        messageCount={messages.length}
        channels={meshcoreConfiguredChatChannels(runtime.channels)}
        myNodeNum={runtime.selfNodeId}
        logPanelVisible={logVisible}
        onLogPanelVisibleChange={onLogVisibleChange}
        ourPosition={runtime.ourPosition}
        gpsLoading={runtime.gpsLoading}
        onRefreshGps={() => {
          void runtime.refreshOurPosition();
        }}
        onLocationChanged={() => {
          void runtime.refreshOurPosition();
        }}
        onGpsIntervalChange={runtime.updateGpsInterval}
        onNodesPruned={() => {
          void runtime.refreshNodesFromDb();
          void db.refreshNodesFromDb({ nodesMode: 'replace' });
        }}
        onMessagesPruned={(opts) => {
          const replace =
            opts?.replaceFromDb ||
            opts?.messagesMode === 'replace' ||
            opts?.clearedAll ||
            opts?.clearedChannel != null;
          if (opts?.clearedAll) {
            clearPersistedLastReadForProtocol('meshcore', readScope);
            clearPersistedRoomsLastRead(readScope);
          } else if (opts?.clearedChannel != null) {
            removePersistedLastReadForChannel('meshcore', opts.clearedChannel, readScope);
            if (opts.clearedChannel === MESHCORE_ROOM_MESSAGE_CHANNEL)
              clearPersistedRoomsLastRead(readScope);
          }
          void runtime.refreshMessagesFromDb({ replaceFromDb: replace });
          void db.refreshMessagesFromDb({ messagesMode: replace ? 'replace' : 'upsert' });
        }}
        onClearMeshcoreRepeaters={runtime.clearAllRepeaters}
        onClearMeshcoreRooms={runtime.clearAllRooms}
      />
      <AppAbout />
    </>
  );
}

export function OperatorRoutes(props: Props) {
  const capabilities = useRadioProvider('meshcore');
  switch (props.slot) {
    case 'TAK':
      return <TakServer capabilities={capabilities} meshcoreIdentityId={props.session.identity} />;
    case 'TeamRoster':
    case 'TeamContacts':
      return <TeamRoute session={props.session} roster={props.slot === 'TeamRoster'} />;
    case 'ScheduledBroadcasts':
      return <ScheduledBroadcasts />;
    case 'Incident':
      return <IncidentRoute session={props.session} />;
    case 'App':
      return <SettingsRoute {...props} />;
    default:
      return null;
  }
}
