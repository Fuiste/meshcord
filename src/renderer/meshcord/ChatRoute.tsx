import { useMemo, useState } from 'react';

import type { ChatPanelProps } from '../components/ChatPanel';
import ChatSurface from '../components/ChatSurface';
import type { ConversationSelection } from '../components/meshcord/conversationSelection';
import { useToast } from '../components/Toast';
import { useProtocolDbRefresh } from '../hooks/useDbRefresh';
import { buildMeshcoreChannelKeyByIndex } from '../lib/channelIdentity';
import { meshcoreChatMessageRoute } from '../lib/chatMessageRoute';
import { removePersistedLastReadForChannel } from '../lib/chatPanelProtocolStorage';
import { meshcoreMessageReceptionStats } from '../lib/chatSignalReport';
import type { PendingMessageFocus } from '../lib/globalMessageSearch';
import { canTransmitLocation } from '../lib/locationTransmit';
import { currentMeshcordRadioScope } from '../lib/meshcordRadioScope';
import { meshcoreConfiguredChatChannels } from '../lib/meshcoreConfiguredChatChannels';
import {
  loadMeshcoreFloodScopePresets,
  rememberMeshcoreFloodScopePreset,
} from '../lib/meshcoreFloodScopePresetsStorage';
import { runChatCommand } from './chatCommandAdapter';
import type { ChatAddress } from './chatCommands';
import { useMeshcordOperatorSettings } from './operatorSettings';
import type { MeshcordSession } from './session';
import { useMeshcordReadScope } from './useMeshcordReadScope';
import { useMeshcordSelf } from './useMeshcordSelf';

export interface ChatRouteProps {
  session: MeshcordSession;
  visible: boolean;
  target?: ConversationSelection | null;
  onTargetConsumed?: () => void;
  focus?: PendingMessageFocus | null;
  onFocusConsumed?: () => void;
  onOpenGlobalMessageSearch?: () => void;
  onOpenRoom: (peer: number) => void;
}

export default function ChatRoute({
  session,
  visible,
  target,
  onTargetConsumed,
  focus,
  onFocusConsumed,
  onOpenGlobalMessageSearch,
  onOpenRoom,
}: ChatRouteProps) {
  const { runtime, identity, operational } = session;
  const readScope = useMeshcordReadScope(identity);
  const { addToast } = useToast();
  const signature = identity ? currentMeshcordRadioScope(identity) : undefined;
  const radio = { identity: identity ?? '', signature: signature ?? '' };
  const keys = useMemo(() => buildMeshcoreChannelKeyByIndex(runtime.channels), [runtime.channels]);
  const address = (index: number, peer?: number): ChatAddress =>
    peer != null ? { kind: 'dm', peer } : { kind: 'channel', index, key: keys[index] };
  const db = useProtocolDbRefresh('meshcore', identity);
  const channels = useMemo(
    () => meshcoreConfiguredChatChannels(runtime.channels),
    [runtime.channels],
  );
  const self = useMeshcordSelf(session);
  const ownNodeIds = useMemo(() => Array.from(self.ids), [self]);
  const settings = useMeshcordOperatorSettings();
  const [scopePresets, setScopePresets] = useState(loadMeshcoreFloodScopePresets);
  const onSend: ChatPanelProps['onSend'] = (text, channel, destination, reply) =>
    runChatCommand((commands) =>
      commands.send(
        radio,
        address(channel, destination),
        text,
        reply == null ? undefined : String(reply),
      ),
    );
  const onResend: ChatPanelProps['onResend'] = (message) => {
    const id = message.storeId ?? String(message.packetId ?? message.id ?? '');
    try {
      runChatCommand((commands) =>
        commands.resend(radio, address(message.channel, message.to), id),
      );
    } catch (error) {
      // catch-no-log-ok The operator receives the typed resend failure immediately in this toast.
      addToast(error instanceof Error ? error.message : String(error), 'error');
    }
  };
  const clearMessages: NonNullable<ChatPanelProps['onClearChannelMessages']> = async (
    channel,
    radio,
    channelKey,
  ) => {
    await window.electronAPI.db.clearMeshcoreMessagesByChannel(channel, radio, channelKey);
    removePersistedLastReadForChannel('meshcore', channel, readScope);
    await Promise.all([
      runtime.refreshMessagesFromDb({ replaceFromDb: true }),
      db.refreshMessagesFromDb({ messagesMode: 'replace' }),
    ]);
  };
  return (
    <ChatSurface
      key={readScope}
      readScope={readScope}
      presentation="conversation"
      protocol="meshcore"
      identityId={identity}
      messages={session.messages}
      nodes={session.nodes}
      channels={channels}
      myNodeNum={self.radio}
      ownNodeIds={ownNodeIds}
      onSend={onSend}
      onResend={onResend}
      onReact={runtime.sendReaction}
      onCancelPendingDmAck={runtime.cancelPendingDmAck}
      isActive={visible}
      composerDisabled={!visible}
      isConnected={operational}
      connectionType={runtime.state.connectionType}
      onNodeClick={session.openNode}
      onOpenRoom={onOpenRoom}
      initialDmTarget={visible && target?.kind === 'dm' ? target.id : null}
      initialChannelTarget={visible && target?.kind === 'channel' ? target.id : null}
      onDmTargetConsumed={onTargetConsumed}
      onChannelTargetConsumed={onTargetConsumed}
      initialMessageFocus={visible ? focus : null}
      onMessageFocusConsumed={onFocusConsumed}
      onOpenGlobalMessageSearch={onOpenGlobalMessageSearch}
      meshcoreChannelSources={runtime.channels}
      meshcoreChannelManagementDisabled={!operational}
      onSetMeshcoreChannel={runtime.setMeshcoreChannel}
      onDeleteMeshcoreChannel={runtime.deleteMeshcoreChannel}
      onImportContactFromQr={runtime.importContactFromQr}
      onClearChannelMessages={clearMessages}
      getReceptionStats={(message) =>
        meshcoreMessageReceptionStats(message, runtime.rawPackets, runtime.channels)
      }
      getMessageRoute={(message) =>
        meshcoreChatMessageRoute(message, runtime.rawPackets, runtime.channels)
      }
      meshcoreFloodScopeHashtag={settings.meshcoreFloodScopeHashtag}
      meshcoreFloodScopePresets={scopePresets}
      onRememberMeshcoreFloodScopePreset={(hashtag) => {
        setScopePresets(rememberMeshcoreFloodScopePreset(loadMeshcoreFloodScopePresets(), hashtag));
      }}
      applyMeshcoreFloodScopeHashtag={runtime.applyMeshcoreFloodScopeHashtag}
      resolveShareLocation={
        canTransmitLocation({ protocol: 'meshcore' })
          ? async () => {
              const position = await runtime.refreshOurPosition();
              return position ? { lat: position.lat, lon: position.lon } : null;
            }
          : undefined
      }
      compactMode={settings.compactMode}
      alwaysShowMessageActions={settings.alwaysShowMessageActions}
    />
  );
}
