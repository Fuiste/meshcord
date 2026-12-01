import type { Connection } from '@liamcottle/meshcore.js';
import { Effect } from 'effect';

import { getIdentity } from '@/renderer/stores/identityStore';
import type { FloodKey } from '@/shared/meshcordFlood';

import { loadConversationPrefs } from '../conversationPinStorage';
import { connectionDriver } from '../drivers/ConnectionDriver';
import { applyMeshcoreFloodScope } from '../meshcoreFloodScope';
import { withMeshcoreFloodScopeOverride } from '../meshcoreFloodScopeSend';
import { tryGetMeshcoreSession } from '../sessions/meshcoreSession';
import {
  channelFingerprint,
  FloodRetryError,
  meshcordRadioKey,
  retryQuietFlood,
  sendObservedChannelText,
} from './floodAttempts';
import {
  clearHeardRepeatWindowIfMessage,
  confirmHeardRepeatWindow,
  getMeshcoreChannelSecretsByIndex,
  openHeardRepeatWindow,
} from './heardRepeatTracker';

export const resendQuietChannel = Effect.fn('meshcord.resendQuietChannel')(function* (
  key: FloodKey,
  identity: string,
  messageId: string,
  radioScope: string,
) {
  const archived = () =>
    loadConversationPrefs('meshcore', identity).archived.includes(`ch:${key.channel}`);
  if (archived())
    return yield* new FloodRetryError({ message: 'unarchive this conversation before sending' });
  const session = tryGetMeshcoreSession();
  const self = getIdentity(identity)?.selfNodeNum;
  const name = self != null ? session?.getSelfName?.(self) : undefined;
  if (!name || meshcordRadioKey(identity) !== key.radio)
    return yield* new FloodRetryError({ message: 'reconnect the original meshcore radio' });

  if (session?.ensureTcpLiveForUserTx)
    yield* Effect.tryPromise({
      try: session.ensureTcpLiveForUserTx,
      catch: () =>
        new FloodRetryError({ message: 'unable to reconnect the original meshcore radio' }),
    });
  const handle = connectionDriver.getHandle(identity) as Connection | undefined;
  const fingerprint = () => channelFingerprint(getMeshcoreChannelSecretsByIndex().get(key.channel));
  const originalChannel = fingerprint();
  if (!handle || !originalChannel)
    return yield* new FloodRetryError({
      message: 'the original radio or channel key is unavailable',
    });

  yield* retryQuietFlood(key, originalChannel, async (route, token) => {
    const validate = () => {
      if (archived()) throw new Error('unarchive this conversation before sending');
      if (
        meshcordRadioKey(identity) !== route.radio ||
        connectionDriver.getHandle(identity) !== handle ||
        fingerprint() !== route.channelFingerprint
      )
        throw new Error('the connected radio or channel changed');
    };
    await withMeshcoreFloodScopeOverride(
      async (scope) => {
        validate();
        await applyMeshcoreFloodScope(handle, scope);
      },
      radioScope,
      route.scope === radioScope ? undefined : route.scope,
      async () => {
        validate();
        const now = Date.now();
        openHeardRepeatWindow(
          identity,
          messageId,
          undefined,
          now,
          {
            channelIndex: key.channel,
            senderName: name,
            currentHandle: () => connectionDriver.getHandle(identity),
            wireText: route.wireText,
            sentAtSec: Math.floor(now / 1000),
          },
          { route, token },
        );
        try {
          await sendObservedChannelText(handle, key.channel, route.wireText);
          confirmHeardRepeatWindow(identity, messageId);
        } catch (cause) {
          clearHeardRepeatWindowIfMessage(identity, messageId);
          throw cause;
        }
      },
    );
  });
});
