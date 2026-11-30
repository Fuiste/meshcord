import { Data, Effect, Exit, Scope, Semaphore } from 'effect';

import { bytesToHex } from '@/shared/hexBytes';
import {
  directDestination,
  type DirectPeer,
  directRequestText,
  hasDirectRoute,
  parseDirectRequest,
  rawMediaCommand,
} from '@/shared/meshcordMedia/direct';
import {
  encodeData,
  encodeFetch,
  MEDIA_CHANNEL_TYPE,
  parseData,
  parseEnvelope,
  parseFetch,
} from '@/shared/meshcordMedia/wire';

import { getLiveChannelKey } from '../../stores/liveChannelKeyStore';
import { offlineMeshcordRadioScope } from '../meshcordRadioScope';
import { runMeshcoreCompanionCli } from '../meshcore/meshcoreCompanionCli';
import type { MeshCoreConnection } from '../meshcore/meshcoreHookTypes';
import { MC_RESP_ERR, MC_RESP_OK } from '../meshcoreWireCodes';
import type { ChatMessage } from '../types';
import {
  canServe,
  directAddress,
  loadMedia,
  type MediaAddress,
  registerMedia,
  storePart,
} from './cache';
import { bindMediaCapability, type RadioRouteError, verifyMediaCapability } from './route';

interface Session {
  identity: string;
  protocolVersion?: number | null;
  conn: MeshCoreConnection;
  key: Uint8Array;
  active(): boolean;
  peerKey(node: number): Uint8Array | undefined;
  peer(destination: string): DirectPeer | undefined;
}
let current: Session | undefined;
const localRadio = (session: Session) => 'meshcore:pk:' + bytesToHex(session.key);
export function mediaRadioScope(identity: string) {
  return current?.identity === identity && current.active()
    ? localRadio(current)
    : offlineMeshcordRadioScope(identity);
}
// The companion returns untagged OK/ERR receipts for raw and channel-data writes.
const mediaWrites = Semaphore.makeUnsafe(1);
let control: ((address: MediaAddress, indices?: number[]) => void) | undefined;
export function mediaPeerKey(
  identity: string,
  node: number | undefined,
  known?: string,
): string | undefined {
  if (known && /^[0-9a-f]{64}$/i.test(known)) return 'dm:' + known.toLowerCase();
  if (node === undefined || current?.identity !== identity) return;
  const key = current.peerKey(node);
  return key && directDestination(key);
}
export function mediaAddress(
  identity: string,
  channel: number,
  sid: number,
  key?: string,
): MediaAddress | undefined {
  const live = key ?? getLiveChannelKey('meshcore', channel);
  if (channel < 0 && !live?.startsWith('dm:')) return;
  const radio = mediaRadioScope(identity);
  return live && radio ? { identity: radio, channelKey: live, sid } : undefined;
}
export function rememberMediaAnnouncement(identity: string, message: ChatMessage) {
  if (current?.identity !== identity || !current.active()) return;
  if (message.status === 'sending') return;
  const direct = message.channel < 0 && message.to != null;
  if (!direct && (message.channel < 0 || message.to != null)) return;
  const destination = direct ? mediaPeerKey(identity, message.sender_id) : message.channelKey;
  if (direct && destination && message.receivedVia === 'rf') {
    const request = parseDirectRequest(message.payload);
    if (destination.slice(3, 15) === request?.requester) {
      control?.(
        { identity: localRadio(current), channelKey: destination, sid: request.sid },
        request.indices,
      );
      return;
    }
  }
  const env = parseEnvelope(message.payload);
  if (!env) return;
  const address = mediaAddress(identity, message.channel, env.sid, destination);
  if (address) {
    void registerMedia(address, env, String(message.sender_id)).catch(() => {
      // An ambiguous sid must never replace an existing clip.
    });
  }
}
class MediaTransferError extends Data.TaggedError('MediaTransferError')<{
  readonly message: string;
}> {}
const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) =>
      new MediaTransferError({
        message: cause instanceof Error ? cause.message : 'media operation failed',
      }),
  });
function ensureDestination(session: Session, address: MediaAddress, channel: number) {
  const sameDestination =
    channel >= 0
      ? getLiveChannelKey('meshcore', channel) === address.channelKey
      : !!session.peer(address.channelKey);
  return current === session &&
    session.active() &&
    localRadio(session) === address.identity &&
    sameDestination
    ? Effect.void
    : Effect.fail(
        new MediaTransferError({ message: 'connect the original meshcore radio and channel' }),
      );
}
export const checkedRadio: (
  address: MediaAddress,
  channel: number,
) => Effect.Effect<Session, MediaTransferError | RadioRouteError> = Effect.fn(
  'MediaMesh.checkedRadio',
)(function* (address: MediaAddress, channel: number) {
  const session = current;
  if (!session)
    return yield* new MediaTransferError({ message: 'connect your meshcore companion' });
  yield* ensureDestination(session, address, channel);
  yield* verifyMediaCapability(session);
  yield* ensureDestination(session, address, channel);
  return session;
});
/** meshcore.js exposes the raw write without its companion receipt. Own both listeners until completion or interruption. */
function acceptedRaw(conn: MeshCoreConnection, bytes: Uint8Array) {
  return Effect.callback<undefined, MediaTransferError>((resume) => {
    const remove = () => {
      conn.off(MC_RESP_OK, ok);
      conn.off(MC_RESP_ERR, fail);
    };
    const ok = () => {
      remove();
      resume(Effect.succeed(undefined));
    };
    const fail = () => {
      remove();
      resume(
        Effect.fail(
          new MediaTransferError({ message: 'companion rejected the direct media packet' }),
        ),
      );
    };
    conn.on(MC_RESP_OK, ok);
    conn.on(MC_RESP_ERR, fail);
    void conn.sendToRadioFrame(bytes).catch(fail);
    return Effect.sync(remove);
  }).pipe(
    Effect.timeout('8 seconds'),
    Effect.mapError((error) =>
      error._tag === 'TimeoutError'
        ? new MediaTransferError({ message: 'direct media packet receipt timed out' })
        : error,
    ),
  );
}
const transmit = Effect.fn('MediaMesh.transmit')(function* (
  session: Session,
  address: MediaAddress,
  channel: number,
  bytes: Uint8Array,
) {
  yield* ensureDestination(session, address, channel);
  if (channel >= 0) {
    yield* attempt(() =>
      session.conn.sendChannelData(channel, 0xff, new Uint8Array(), MEDIA_CHANNEL_TYPE, bytes),
    ).pipe(
      Effect.timeout('8 seconds'),
      Effect.mapError((error) =>
        error._tag === 'TimeoutError'
          ? new MediaTransferError({ message: 'channel media packet receipt timed out' })
          : error,
      ),
    );
    return;
  }
  const peer = session.peer(address.channelKey);
  if (!peer) return yield* new MediaTransferError({ message: 'direct media contact unavailable' });
  if (!hasDirectRoute(peer))
    return yield* new MediaTransferError({
      message: 'direct media requires a known meshcore route with one-byte path hashes',
    });
  yield* acceptedRaw(session.conn, rawMediaCommand(peer, bytes));
});
export const fetchMedia: (
  address: MediaAddress,
  channel: number,
) => Effect.Effect<void, MediaTransferError | RadioRouteError> = Effect.fn('MediaMesh.fetch')(
  function* (address: MediaAddress, channel: number) {
    const clip = yield* attempt(() => loadMedia(address));
    if (!clip)
      return yield* new MediaTransferError({ message: 'media announcement is unavailable' });
    const missing = clip.parts.flatMap((part, i) => (part ? [] : [i]));
    if (!missing.length) return;
    const indices = missing.length === clip.parts.length ? undefined : missing;
    const radio = yield* checkedRadio(address, channel);
    const peer = channel < 0 ? radio.peer(address.channelKey) : undefined;
    if (peer && !hasDirectRoute(peer)) {
      // The field companion pins VR3 and its path exchange to radio2 when media sharing is off.
      const sharing = yield* attempt(() =>
        runMeshcoreCompanionCli(radio.conn, 'get mediamesh.share'),
      );
      if (sharing.kind !== 'ok' || !/^>\s*off$/i.test(sharing.reply.trim()))
        return yield* new MediaTransferError({
          message: 'direct media needs a known route or confirmed radio2-only discovery',
        });
      yield* ensureDestination(radio, address, channel);
      yield* attempt(() =>
        radio.conn.sendTextMessage(peer.key, directRequestText(address.sid, radio.key, indices)),
      );
      return;
    }
    yield* transmit(radio, address, channel, encodeFetch(address.sid, radio.key, indices));
  },
  (effect) => mediaWrites.withPermit(effect),
);
interface GroupData {
  channelIdx: number;
  dataType: number;
  data: Uint8Array | number[];
}
function groupFrame(value: unknown): GroupData | undefined {
  if (!value || typeof value !== 'object') return;
  const candidate = value as Partial<GroupData>;
  if (
    candidate.dataType !== MEDIA_CHANNEL_TYPE ||
    !Number.isInteger(candidate.channelIdx) ||
    candidate.channelIdx! < 0 ||
    !(candidate.data instanceof Uint8Array || Array.isArray(candidate.data)) ||
    candidate.data.length > 180
  )
    return;
  return candidate as GroupData;
}
/** Translate SDK callbacks into fibers owned by the physical connection. Closing the scope interrupts airtime waits and pending jobs. */
export function bindMediaSession(session: Session): () => void {
  current = session;
  const scope = Scope.makeUnsafe();
  const dispatch = (job: Effect.Effect<void, Error>) => {
    Effect.runFork(Effect.forkIn(job.pipe(Effect.ignore), scope, { startImmediately: true }));
  };
  const disposeCapability = bindMediaCapability(session, dispatch);
  let serving = false;
  let lastServe = 0;
  const serve = Effect.fn('MediaMesh.serve')(function* (
    address: MediaAddress,
    channel: number,
    indices?: number[],
    saltOk = false,
    discover = false,
  ) {
    if (current !== session || !session.active() || serving || Date.now() - lastServe < 3000)
      return;
    serving = true;
    try {
      const clip = yield* attempt(() => loadMedia(address));
      if (!clip || !canServe(clip)) return;
      lastServe = Date.now();
      if (discover) {
        for (let n = 0; n < 20; n++) {
          const peer = session.peer(address.channelKey);
          if (!peer || hasDirectRoute(peer)) break;
          yield* Effect.sleep('400 millis');
        }
      }
      const requested = indices ?? Array.from({ length: clip.parts.length }, (_, i) => i);
      for (const i of requested) {
        if (!canServe(clip)) return;
        const body = clip.parts[i];
        if (!body) continue;
        const salt = saltOk ? crypto.getRandomValues(new Uint8Array(1))[0] : undefined;
        yield* mediaWrites.withPermit(
          Effect.gen(function* () {
            const radio = yield* checkedRadio(address, channel);
            if (radio !== session) return;
            yield* transmit(radio, address, channel, encodeData(address.sid, i, body, salt));
          }),
        );
        yield* Effect.sleep('900 millis');
      }
    } finally {
      serving = false;
    }
  });
  control = (address, indices) => {
    dispatch(serve(address, -1, indices, false, true));
  };
  const handle = Effect.fn('MediaMesh.receive')(function* (bytes: Uint8Array, channel: number) {
    if (current !== session || !session.active()) return;
    const data = parseData(bytes),
      request = parseFetch(bytes);
    const sid = data?.sid ?? request?.sid;
    if (sid === undefined) return;
    const address =
      channel < 0
        ? yield* attempt(() => directAddress(localRadio(session), sid))
        : mediaAddress(session.identity, channel, sid);
    if (!address || current !== session || !session.active()) return;
    if (data) yield* attempt(() => storePart(address, data.index, data.body));
    else if (
      request &&
      (channel >= 0 || address.channelKey.slice(3, 15) === bytesToHex(bytes.subarray(6, 12)))
    )
      yield* serve(address, channel, request.indices, request.saltOk);
  });
  const groupReceive = (raw: unknown) => {
    const group = groupFrame(raw);
    if (group) dispatch(handle(new Uint8Array(group.data), group.channelIdx));
  };
  const directReceive = (raw: unknown) => {
    if (!raw || typeof raw !== 'object' || !('payload' in raw)) return;
    const bytes = raw.payload;
    if (!(bytes instanceof Uint8Array || Array.isArray(bytes)) || bytes.length > 180) return;
    dispatch(handle(new Uint8Array(bytes), -1));
  };
  session.conn.on(27, groupReceive);
  session.conn.on(0x84, directReceive);
  return () => {
    session.conn.off(27, groupReceive);
    session.conn.off(0x84, directReceive);
    disposeCapability();
    if (current === session) {
      current = undefined;
      control = undefined;
    }
    Effect.runFork(Scope.close(scope, Exit.succeed(undefined)));
  };
}
