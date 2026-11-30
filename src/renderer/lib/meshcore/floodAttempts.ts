import { sha256 } from '@noble/hashes/sha2.js';
import { Data, Effect } from 'effect';

import { getIdentity } from '@/renderer/stores/identityStore';
import { bytesToHex } from '@/shared/hexBytes';
import type { FloodKey, FloodOutcome, FloodRoute } from '@/shared/meshcordFlood';
import { encodeMeshcoreGroupText } from '@/shared/meshcoreGroupText';

import { currentMeshcoreSendingScope } from '../meshcoreFloodScopeSend';
import { observeCompanionChannelSends } from './observedChannelSend';

export { sendObservedChannelText } from './observedChannelSend';

export const floodKeyId = (key: FloodKey) => `${key.radio}:${key.channel}:${key.timestamp}`;

export const meshcordPublicKey = (signature: string | undefined) =>
  /^meshcore:pk:([a-f0-9]{64})$/i.exec(signature ?? '')?.[1]?.toLowerCase();

export const meshcordRadioKey = (identityId: string) =>
  meshcordPublicKey(getIdentity(identityId)?.signature);

export const channelFingerprint = (secret?: Uint8Array) =>
  secret?.length === 16 ? bytesToHex(sha256(secret)) : undefined;

interface ListeningAttempt {
  messageId: string;
  token: string;
  route: FloodRoute;
  handle: unknown;
  currentHandle: () => unknown;
  secret: Uint8Array;
  sender: string;
  timer?: ReturnType<typeof setTimeout>;
}

const listening = new Map<string, ListeningAttempt>();
const radioLogsSeen = new Set<string>();
const changes = new EventTarget();
const api = () =>
  typeof window !== 'undefined' && 'meshcord' in window ? window.meshcord.flood : undefined;

export function observeFloodChanges(key: FloodKey, refresh: () => void) {
  const name = floodKeyId(key);
  changes.addEventListener(name, refresh);
  return () => {
    changes.removeEventListener(name, refresh);
  };
}

export const notifyFloodChange = (key: FloodKey) =>
  changes.dispatchEvent(new Event(floodKeyId(key)));

// Companion firmware may omit raw RX logging. A real packet-log push in the
// current connection establishes observation support, even on an otherwise quiet channel.
export function observeRadioLog(identity: string) {
  radioLogsSeen.add(identity);
}

export function finishFlood(
  identity: string,
  outcome: Exclude<FloodOutcome, 'listening'>,
  messageId?: string,
) {
  const active = listening.get(identity);
  if (!active || (messageId !== undefined && active.messageId !== messageId)) return;
  clearTimeout(active.timer);
  listening.delete(identity);
  void api()
    ?.finish(active.token, outcome)
    .then(() => notifyFloodChange(active.route), journalError);
}

function journalError(error: unknown) {
  console.warn(
    'mcL1502 [meshcord] flood journal unavailable',
    error instanceof Error ? error.name : 'error',
  );
}

export function disconnectFloodObservation(identity: string) {
  finishFlood(identity, 'incomplete');
  radioLogsSeen.delete(identity);
}

export function invalidateChangedFloodChannels(secrets: ReadonlyMap<number, Uint8Array>) {
  for (const [identity, attempt] of listening) {
    if (channelFingerprint(secrets.get(attempt.route.channel)) !== attempt.route.channelFingerprint)
      finishFlood(identity, 'incomplete');
  }
}

export function renameFloodObservation(identity: string, fromId: string, toId: string) {
  const active = listening.get(identity);
  if (active?.messageId === fromId) active.messageId = toId;
}

export function beginFloodObservation(
  identity: string,
  messageId: string,
  timestamp: number,
  channel: number,
  wireText: string,
  secret?: Uint8Array,
  claim?: { route: FloodRoute; token: string },
  sender = '',
  currentHandle?: () => unknown,
) {
  // Other channel sends supersede the tracker even when their own route is ineligible.
  finishFlood(identity, 'incomplete');
  const radio = meshcordRadioKey(identity);
  const fingerprint = channelFingerprint(secret);
  const scope = currentMeshcoreSendingScope();
  const journal = api();
  if (!radio || !secret || !fingerprint || scope === undefined || !journal || !currentHandle)
    return;
  const route = claim?.route ?? {
    radio,
    channel,
    timestamp,
    wireText,
    scope,
    channelFingerprint: fingerprint,
  };
  const token = claim?.token ?? crypto.randomUUID();
  const attempt = {
    messageId,
    token,
    route,
    secret,
    sender,
    handle: currentHandle(),
    currentHandle,
  };
  listening.set(identity, attempt);
  if (!claim)
    void journal.begin(route, token).then(
      () => notifyFloodChange(route),
      (error: unknown) => {
        if (listening.get(identity) === attempt) listening.delete(identity);
        journalError(error);
      },
    );
}

// The SDK stamps the GRP_TXT with the current Unix second synchronously on entry.
// Store the encrypted packet digest for late RX after another send, a timeout or a restart.
observeCompanionChannelSends((handle, channel, text, start, end) => {
  for (const active of listening.values()) {
    if (
      active.handle !== handle ||
      active.route.channel !== channel ||
      active.route.wireText !== text ||
      !active.sender ||
      end < start ||
      end - start > 1
    )
      continue;
    const digest = (sec: number) =>
      bytesToHex(sha256(encodeMeshcoreGroupText(active.secret, sec, active.sender + ': ' + text)));
    const digests = start === end ? [digest(start)] : [digest(start), digest(end)];
    void api()?.bind(active.token, digests).catch(journalError);
  }
});

export function observeForwardedGroupText(identity: string, inner: Uint8Array): void {
  const radio = meshcordRadioKey(identity);
  if (!radio) return;
  void api()
    ?.heard(radio, bytesToHex(sha256(inner)))
    .then((matched) => {
      if (!matched) return;
      const active = listening.get(identity);
      if (active?.token === matched.token) {
        clearTimeout(active.timer);
        listening.delete(identity);
      }
      notifyFloodChange(matched);
    }, journalError);
}

/** Start the observation interval only once the companion has accepted the TX. */
export function confirmFloodObservation(identity: string, messageId: string, windowMs: number) {
  const active = listening.get(identity);
  if (active?.messageId !== messageId || active.timer !== undefined) return;
  const hasRxFeed = radioLogsSeen.has(identity);
  active.timer = setTimeout(() => {
    if (listening.get(identity) !== active) return;
    const continuous =
      hasRxFeed && active.handle != null && active.currentHandle() === active.handle;
    finishFlood(identity, continuous ? 'quiet' : 'incomplete');
  }, windowMs);
}

export class FloodRetryError extends Data.TaggedError('FloodRetryError')<{ message: string }> {}

/** SQLite claims one attempt before any radio handoff. An ambiguous handoff stays incomplete. */
export const retryQuietFlood = Effect.fn('meshcord.retryQuietFlood')(function* (
  key: FloodKey,
  fingerprint: string,
  transmit: (route: FloodRoute, token: string) => Promise<void>,
) {
  const journal = api();
  if (!journal) return yield* new FloodRetryError({ message: 'flood journal is unavailable' });
  const token = crypto.randomUUID();
  const error = (cause: unknown) =>
    new FloodRetryError({
      message: cause instanceof Error ? cause.message : 'unable to re-send this message',
    });
  const route = yield* Effect.tryPromise({
    try: () => journal.claim(key, fingerprint, token),
    catch: error,
  });
  notifyFloodChange(key);
  yield* Effect.tryPromise({ try: () => transmit(route, token), catch: error }).pipe(
    Effect.onError(() =>
      Effect.tryPromise({ try: () => journal.finish(token, 'incomplete'), catch: error }).pipe(
        Effect.tap(() => Effect.sync(() => notifyFloodChange(key))),
        Effect.ignore,
      ),
    ),
  );
});
