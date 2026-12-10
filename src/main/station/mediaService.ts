import { randomInt, randomUUID } from 'node:crypto';

import { Effect, Schedule } from 'effect';

import { parseDirectRequest } from '../../shared/meshcordMedia/direct';
import type { MediaFetch, MediaPublish } from '../../shared/meshcordMedia/station';
import { encodeData, encodeFetch } from '../../shared/meshcordMedia/wire';
import { StationFailure, stationIO } from './failure';
import type { MediaTarget, RadioMediaFrame } from './meshcoreMedia';
import type { MeshcoreSession } from './meshcoreSession';
import type { makeOutbox } from './outbox';
import type { ConnectedRadio, makeRadioRegistry } from './radios';
import type { StationConversation } from './storeTypes';
import type { StationStoreClient } from './storeWorker';

function destination(c: StationConversation, allowCleartext: boolean): MediaTarget {
  return c.kind === 'channel'
    ? { kind: 'channel', slot: c.channel_index, fingerprint: c.fingerprint }
    : { kind: 'direct', publicKey: c.peer_key, allowCleartext };
}

export function makeMediaCommands(
  store: StationStoreClient,
  radios: Effect.Success<ReturnType<typeof makeRadioRegistry>>,
  submit: ReturnType<typeof makeOutbox>,
  changed: () => void,
) {
  return Effect.fn('Media.command')(function* (
    command: MediaPublish | MediaFetch,
    automatic?: boolean,
  ) {
    const pending = yield* stationIO(() => store.reserveMedia(command, automatic ?? false));
    if (pending.replay) {
      if (pending.replay.state === 'complete') return pending.replay.result;
      return yield* new StationFailure({
        code: pending.replay.code ?? 'busy',
        message: pending.replay.message ?? 'Media command is pending',
      });
    }
    const { artifact, conversation } = pending;
    const work = Effect.gen(function* () {
      if (pending.missing?.length === 0)
        return { artifact_id: artifact.artifact_id, state: 'available' };
      const entry = yield* radios.selected(command.radio_id);
      if (command.kind === 'media.publish' && pending.announcement) {
        if (
          !(yield* stationIO(() =>
            entry.session.mediaRoute(destination(conversation, command.allow_cleartext)),
          ))
        )
          return yield* new StationFailure({
            code: 'unsupported',
            message: 'A verified radio2 media route is required',
          });
        const operation = yield* submit({
          kind: 'chat.send',
          command_id: 'media-' + artifact.artifact_id,
          radio_id: command.radio_id,
          conversation_id: conversation.conversation_id,
          text: pending.announcement,
        });
        return {
          artifact_id: artifact.artifact_id,
          operation_id: operation.operation_id,
          state: 'announcement_queued',
        };
      }
      const { missing, fetchAttempt } = pending;
      if (!missing || !fetchAttempt)
        return yield* new StationFailure({ code: 'internal', message: 'Expected a media request' });
      const retrySequence = fetchAttempt > 1 ? fetchAttempt - 2 : undefined;
      const mask =
        retrySequence === undefined && missing.length === artifact.packets ? undefined : missing;
      const frame = encodeFetch(
        artifact.sid,
        Buffer.from(command.radio_id, 'hex'),
        mask,
        retrySequence,
      );
      yield* stationIO(() =>
        entry.session.sendMedia(destination(conversation, command.allow_cleartext), frame),
      );
      return { artifact_id: artifact.artifact_id, state: 'fetch_requested' };
    });
    const fetchId = command.kind === 'media.fetch' ? artifact.artifact_id : undefined;
    const result = yield* work.pipe(
      Effect.tapError((error) =>
        stationIO(() =>
          store.finishMedia(
            command.command_id,
            { state: 'failed', code: error.code, message: error.message },
            fetchId,
          ),
        ).pipe(Effect.tap(() => Effect.sync(changed))),
      ),
    );
    yield* stationIO(() =>
      store.finishMedia(command.command_id, { state: 'complete', result }, fetchId),
    );
    changed();
    return result;
  }, Effect.uninterruptible);
}

/** SQLite owns the opt-in boundary, quiet period and retry budget across restarts. */
export const startPhotoDownloads = Effect.fn('Media.startPhotoDownloads')(function* (
  store: StationStoreClient,
  radios: Effect.Success<ReturnType<typeof makeRadioRegistry>>,
  media: ReturnType<typeof makeMediaCommands>,
) {
  const checkRadio = Effect.fn('Media.checkPhotoDownloads')(function* (radio: string) {
    const photo = yield* stationIO(() => store.nextAutoPhoto(radio));
    if (photo)
      yield* media(
        {
          kind: 'media.fetch',
          command_id: randomUUID(),
          radio_id: radio,
          artifact_id: photo.artifact_id,
          allow_cleartext: false,
        },
        true,
      );
  });
  const tick = Effect.suspend(() =>
    Effect.forEach(
      radios.list(),
      ({ radio_id }) =>
        checkRadio(radio_id).pipe(
          Effect.catch((error) => Effect.logDebug('automatic photo request skipped', error.code)),
        ),
      { concurrency: 4, discard: true },
    ),
  );
  yield* Effect.forkScoped(tick.pipe(Effect.repeat(Schedule.spaced('4 seconds'))));
});

/** One sender per physical connection. Slow paced responses run in its scope; receiving
 * and committing the next incoming chunk can continue independently. */
export function makeMediaReceiver(store: StationStoreClient, changed: () => void) {
  let serving = false,
    lastServe = 0;
  return async function handle(
    entry: ConnectedRadio,
    frame: RadioMediaFrame,
    authenticatedPrefix?: string,
  ) {
    const route = frame.slot === undefined ? null : entry.channels.get(frame.slot);
    if (route === undefined) return false;
    const plan = await store.mediaFrame(
      frame.radioId,
      route?.conversation_id ?? null,
      frame.bytes,
      authenticatedPrefix,
      frame.reception,
    );
    changed();
    if (!plan) return false;
    if (serving || Date.now() - lastServe < 3000) return true;
    serving = true;
    lastServe = Date.now();
    const run = Effect.gen(function* () {
      // An authenticated VR3 request can arrive while the return route is being learned.
      if (authenticatedPrefix) yield* Effect.sleep('900 millis');
      for (const i of plan.indices ?? Array.from({ length: plan.artifact.packets }, (_, n) => n)) {
        const part = yield* stationIO(() => store.mediaServePart(plan.artifact.artifact_id, i));
        if (!part) continue;
        const bytes = encodeData(
          plan.artifact.sid,
          i,
          part,
          plan.saltOk ? randomInt(256) : undefined,
        );
        yield* stationIO(() =>
          entry.session.sendMedia(
            destination(plan.conversation, plan.artifact.allow_cleartext),
            bytes,
          ),
        );
        yield* Effect.sleep('900 millis');
      }
    }).pipe(
      Effect.catch((error) => Effect.logWarning('MediaMesh response stopped', error.code)),
      Effect.ensuring(
        Effect.sync(() => {
          serving = false;
        }),
      ),
    );
    await Effect.runPromise(Effect.forkIn(run, entry.scope));
    return true;
  };
}

export function authenticatedMediaFetch(text: string, prefix: string, session: MeshcoreSession) {
  const request = parseDirectRequest(text);
  if (request?.requester !== prefix) return;
  const key = Buffer.from(prefix + '00'.repeat(26), 'hex');
  return {
    radioId: session.radioId,
    observedAt: Date.now(),
    bytes: encodeFetch(request.sid, key, request.indices),
  };
}
