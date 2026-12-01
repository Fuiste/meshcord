import { Cause, Effect, Exit, Layer, ManagedRuntime } from 'effect';

import { loadConversationPrefs } from '../lib/conversationPinStorage';
import { connectionDriver } from '../lib/drivers/ConnectionDriver';
import { getIdentityIdForProtocol } from '../lib/identityByProtocol';
import { currentMeshcordRadioScope } from '../lib/meshcordRadioScope';
import { sendChatOnIdentity } from '../lib/sendChatOnIdentity';
import { messageRecordToChatMessage } from '../lib/storeRecordAdapters';
import { getConnection } from '../stores/connectionStore';
import { getIdentity } from '../stores/identityStore';
import { getLiveChannelKey } from '../stores/liveChannelKeyStore';
import { useMessageStore } from '../stores/messageStore';
import {
  type ChatCommandError,
  chatCommandsLayer,
  MeshcordChatCommands,
  MeshcordChatPort,
} from './chatCommands';

const portLayer = Layer.succeed(MeshcordChatPort, {
  currentRadio: (identity) => {
    if (getIdentityIdForProtocol('meshcore') !== identity) return undefined;
    const radio = getIdentity(identity),
      connection = getConnection(identity);
    const signature = currentMeshcordRadioScope(identity);
    if (
      radio?.protocol.type !== 'meshcore' ||
      !signature ||
      !connection ||
      (connection.status !== 'configured' && connection.status !== 'stale')
    )
      return undefined;
    const self = radio.selfNodeNum || connection.myNodeNum;
    return self ? { signature, self } : undefined;
  },
  channelKey: (index) => getLiveChannelKey('meshcore', index) ?? undefined,
  archived: (identity, view) => loadConversationPrefs('meshcore', identity).archived.includes(view),
  message: (identity, id) => {
    const row = useMessageStore.getState().messages[identity]?.[id];
    return row ? messageRecordToChatMessage(row) : undefined;
  },
  // The shared transport adapter owns provisional rows, SQLite receipt updates, SDK queueing,
  // OpenHop reconnection, DM acknowledgements, and the channel relay observation window.
  dispatch: (identity, request, verifyRoute) =>
    sendChatOnIdentity(identity, {
      ...request,
      beforeTransportWrite: (handle) => {
        verifyRoute();
        if (connectionDriver.getHandle(identity) !== handle)
          throw new Error('the radio connection changed before the write');
      },
    }),
});
const runtime = ManagedRuntime.make(chatCommandsLayer.pipe(Layer.provide(portLayer)));

export function runChatCommand(
  run: (commands: typeof MeshcordChatCommands.Service) => Effect.Effect<string, ChatCommandError>,
): string {
  const result = runtime.runSyncExit(Effect.flatMap(MeshcordChatCommands, run));
  if (Exit.isSuccess(result)) return result.value;
  throw Cause.squash(result.cause);
}
