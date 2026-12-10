import { createHash, randomUUID } from 'node:crypto';

import { Effect, Exit, Scope, Semaphore } from 'effect';

import { storedBluetoothEndpoint } from './bluetoothLocator';
import { resolveBluetoothHandle, StationBluetooth } from './bluetoothProvider';
import { channelFrameId } from './channelFrameId';
import { scopeRecovery } from './channelScope';
import { asFailure, StationFailure, stationIO } from './failure';
import { startInstrument } from './instrumentCollector';
import { authenticatedMediaFetch, makeMediaReceiver } from './mediaService';
import type { MeshcoreHandlers, MeshcoreSession } from './meshcoreSession';
import { type MeshcoreStationMessage, openMeshcoreTcp } from './meshcoreTcp';
import { companionReception } from './messageReception';
import { radioClaims } from './radioClaims';
import { StationSerial } from './serialProvider';
import type { StationConversation, StationDevice } from './storeTypes';
import type { StationStoreClient } from './storeWorker';

export interface ConnectedRadio {
  readonly media: ReturnType<typeof makeMediaReceiver>;
  readonly session: MeshcoreSession;
  readonly device: StationDevice;
  readonly scope: Scope.Closeable;
  readonly epoch: string;
  readonly directLane: Semaphore.Semaphore;
  readonly settingsLane: Semaphore.Semaphore;
  coverageEpoch: number;
  readonly instrument: Effect.Success<ReturnType<typeof startInstrument>>;
  readonly channels: Map<number, StationConversation>;
  observing: boolean;
  closing: boolean;
}

export const makeRadioRegistry = Effect.fn('Station.makeRadioRegistry')(function* (
  store: StationStoreClient,
  changed: () => void,
  profileDirectory: string,
) {
  const scopeGuard = scopeRecovery(profileDirectory);
  const stationScope = yield* Effect.scope;
  const acquireClaims = radioClaims(profileDirectory);
  const admission = yield* Semaphore.make(1);
  const live = new Map<string, ConnectedRadio>();
  const bluetooth = yield* StationBluetooth;
  const serial = yield* StationSerial;

  function companion(device: StationDevice, handlers: MeshcoreHandlers) {
    return device.transport === 'ble'
      ? Effect.try({
          try: () => resolveBluetoothHandle(bluetooth, storedBluetoothEndpoint(device.address)),
          catch: asFailure,
        }).pipe(Effect.flatMap((handle) => bluetooth.open(handle, handlers)))
      : device.transport === 'serial'
        ? serial.open(device, handlers)
        : openMeshcoreTcp(device, handlers);
  }
  const disconnected = Effect.fn('Radio.disconnect')(function* (entry: ConnectedRadio) {
    if (live.get(entry.session.radioId) !== entry) return;
    entry.closing = true;
    yield* Scope.close(entry.scope, Exit.void);
    live.delete(entry.session.radioId);
    yield* stationIO(() => store.interruptRadio(entry.session.radioId));
    yield* stationIO(() => store.boardInterrupt(entry.session.radioId));
    yield* stationIO(() =>
      store.recordStationChange(entry.session.radioId, entry.device.device_id),
    );
    changed();
  });

  async function receive(entry: ConnectedRadio, frame: MeshcoreStationMessage) {
    if (live.get(frame.radioId) !== entry) return Promise.resolve();
    const source =
      frame.kind === 'direct'
        ? frame.peerPrefix
        : frame.kind === 'channel'
          ? frame.fingerprint
          : frame.reason;
    const frameId =
      frame.kind === 'channel'
        ? channelFrameId(
            frame.radioId,
            frame.fingerprint,
            frame.slot,
            frame.timestampSeconds,
            frame.textType,
            frame.text,
          )
        : createHash('sha256')
            .update(
              JSON.stringify([
                frame.kind,
                frame.radioId,
                source,
                frame.kind === 'direct' ? frame.senderPrefix : frame.slot,
                frame.timestampSeconds,
                frame.textType,
                frame.text,
              ]),
            )
            .digest('hex');
    if (frame.kind === 'unassigned')
      return store
        .saveUnassignedChannel({
          radio_id: frame.radioId,
          slot: frame.slot,
          kind: 'text',
          reason: frame.reason,
          observed_at: frame.observedAt,
          timestamp: frame.timestampSeconds * 1000,
          body: frame.text,
          frame_id: frameId,
        })
        .then(changed);
    if (frame.kind === 'direct') {
      const request =
        frame.textType === 0
          ? authenticatedMediaFetch(frame.text, frame.peerPrefix, entry.session)
          : undefined;
      if (request && (await entry.media(entry, request, frame.peerPrefix))) return;
      if (
        frame.textType === 0 &&
        frame.text.startsWith('cc1 ') &&
        (await store.boardFromCompanion(frame.radioId, frame.peerPrefix, frame.text))
      ) {
        changed();
        return;
      }
      return store
        .receiveDirect({
          observed_at: frame.observedAt,
          reception: companionReception(frame.pathLength, frame.snr),
          radio_id: frame.radioId,
          peer_prefix: frame.peerPrefix,
          sender_prefix: frame.senderPrefix,
          text: frame.text,
          text_type: frame.textType,
          timestamp: frame.timestampSeconds * 1000,
          frame_id: frameId,
        })
        .then(changed);
    }
    const channel = entry.channels.get(frame.slot);
    if (channel?.fingerprint !== frame.fingerprint)
      throw new Error('companion reported an unverified channel');
    const separator = frame.text.indexOf(': ');
    const sender = separator > 0 ? frame.text.slice(0, separator) : '';
    const text = separator > 0 ? frame.text.slice(separator + 2) : frame.text;
    return store
      .receive({
        observed_at: frame.observedAt,
        reception: companionReception(frame.pathLength, frame.snr),
        conversation_id: channel.conversation_id,
        group_digest: frame.groupDigest,
        frame_id: frameId,
        sender,
        text,
        timestamp: frame.timestampSeconds * 1000,
      })
      .then(changed);
  }

  const connect = Effect.fn('Radio.connect')(function* (device: StationDevice) {
    const existing = Array.from(live.values()).find(
      (entry) => entry.device.device_id === device.device_id,
    );
    if (existing) return existing.session.radioId;
    const connection = yield* Scope.fork(stationScope, 'sequential');
    let entry: ConnectedRadio | undefined;
    let lost = false;
    const open = Effect.gen(function* () {
      const claimIdentity = yield* acquireClaims(device);
      const handlers: MeshcoreHandlers = {
        onScopeOverride: scopeGuard.mark,
        onRotationGuard: (radio, slot, guarded) => store.rotationGuard(radio, slot, guarded),
        onUnassignedData: async (event) => {
          await store.saveUnassignedChannel({
            radio_id: event.radioId,
            slot: event.slot,
            kind: 'data',
            reason: 'key_transition',
            observed_at: event.observedAt,
            timestamp: null,
            body: null,
            frame_id: event.digest,
          });
          changed();
        },
        onMedia: async (frame) => {
          if (entry && live.get(frame.radioId) === entry) await entry.media(entry, frame);
        },
        onMessage: (frame) => entry && receive(entry, frame),
        onAck: async (event) => {
          if (!entry || live.get(event.radioId) !== entry) return;
          if (
            await store.hearDirectAck(
              event.radioId,
              entry.epoch,
              event.ackCode,
              event.roundTripMs,
              event.observedAt,
            )
          )
            changed();
        },
        onRxLog: async (event) => {
          if (!entry || live.get(event.radioId) !== entry) return;
          entry.observing = true;
          entry.instrument.packet(event);
          if (event.groupReading && (await store.observeGroup(event.radioId, event.groupReading)))
            changed();
        },
        onReceiveGap: (reason, pending) => {
          if (entry) {
            entry.coverageEpoch++;
            entry.instrument.receiveGap();
          }
          Effect.runFork(
            Effect.logWarning('companion receive coverage incomplete', reason, pending),
          );
        },
        onDisconnect: () => {
          lost = true;
          if (entry)
            Effect.runFork(
              admission
                .withPermit(disconnected(entry))
                .pipe(
                  Effect.catch((error) =>
                    Effect.logError('station disconnect cleanup failed', error.code),
                  ),
                ),
            );
        },
      };
      const transport = companion(device, handlers);
      const session = yield* transport.pipe(Effect.mapError(asFailure));
      yield* claimIdentity(session.radioId);
      if (yield* stationIO(() => scopeGuard.pending(session.radioId)))
        yield* stationIO(() => session.restoreChannelScope());
      if (live.has(session.radioId))
        return yield* new StationFailure({
          code: 'conflict',
          message: 'another connection owns this radio',
        });
      yield* stationIO(() =>
        store.verifyDeviceRadio(device.device_id, session.radioId, session.name),
      );
      const guardedSlots = yield* stationIO(() =>
        store.recoverRotations(session.radioId, session.channels),
      );
      const saved = yield* stationIO(() =>
        store.reconcileChannels(
          session.radioId,
          session.channels.map((channel) => ({
            radio_id: session.radioId,
            channel_index: channel.slot,
            fingerprint: channel.fingerprint,
            legacy_key: channel.legacyKey,
            name: channel.name,
          })),
        ),
      );
      yield* stationIO(() => store.recordStationChange(session.radioId, device.device_id));
      if (lost)
        return yield* new StationFailure({
          code: 'unavailable',
          message: 'companion disconnected during discovery',
        });
      entry = {
        session,
        media: makeMediaReceiver(store, changed),
        device,
        scope: connection,
        epoch: randomUUID(),
        directLane: yield* Semaphore.make(1),
        settingsLane: yield* Semaphore.make(1),
        coverageEpoch: 0,
        instrument: yield* startInstrument(store, session, changed),
        observing: false,
        closing: false,
        channels: new Map(saved.map((channel) => [channel.channel_index, channel])),
      };
      live.set(session.radioId, entry);
      // Drain while the receiver's instrument and identity claim are still in scope.
      yield* Effect.addFinalizer(() => Effect.promise(() => session.close()));
      yield* refresh(entry).pipe(
        Effect.catch((error) =>
          Effect.logWarning('station contact inventory unavailable', error.code),
        ),
      );
      if (lost) {
        live.delete(session.radioId);
        return yield* new StationFailure({
          code: 'unavailable',
          message: 'companion disconnected during contact inventory',
        });
      }
      yield* stationIO(() => session.startReceiving(guardedSlots)).pipe(
        Effect.onError(() =>
          Effect.sync(() => {
            if (live.get(session.radioId) === entry) live.delete(session.radioId);
          }),
        ),
      );
      changed();
      return session.radioId;
    });
    return yield* open.pipe(
      Effect.provideService(Scope.Scope, connection),
      Effect.onError(() => Scope.close(connection, Exit.void)),
    );
  });

  const refresh = Effect.fn('Radio.refreshContacts')(function* (entry: ConnectedRadio) {
    const rows = yield* stationIO(() => entry.session.contacts());
    if (live.get(entry.session.radioId) !== entry)
      return yield* new StationFailure({
        code: 'unavailable',
        message: 'radio disconnected during contact inventory',
      });
    const result = yield* stationIO(() =>
      store.reconcileContacts(
        entry.session.radioId,
        rows.map((row) => ({
          public_key: row.publicKey,
          name: row.name,
          type: row.type,
          flags: row.flags,
          last_advert_seconds: row.lastAdvertSeconds,
          latitude: row.latitude,
          longitude: row.longitude,
          modified_seconds: row.lastModifiedSeconds,
        })),
      ),
    );
    while (
      live.get(entry.session.radioId) === entry &&
      (yield* stationIO(() => store.drainDirect(entry.session.radioId))) === 128
    )
      yield* Effect.yieldNow;
    changed();
    return result;
  });
  const describe = () =>
    Array.from(live.values(), ({ session, device, observing }) => ({
      radio_id: session.radioId,
      name: session.name,
      device_id: device.device_id,
      transport: device.transport ?? 'tcp',
      capabilities: { channel_chat: true, repeat_observations: observing },
    }));
  const selected = (key: string) => {
    const entry = live.get(key);
    return entry && !entry.closing
      ? Effect.succeed(entry)
      : Effect.fail(
          new StationFailure({
            code: 'unavailable',
            message: 'the selected radio is disconnected',
          }),
        );
  };
  const maintenanceDevice = Effect.fn('Radio.maintenanceDevice')(function* (id: string) {
    const devices = yield* stationIO(() => store.devices());
    const device = devices.find((d) => d.device_id === id);
    if (!device?.radio_id)
      return yield* new StationFailure({
        code: 'conflict',
        message: 'select a registered device with a verified radio identity',
      });
    const claim = yield* acquireClaims(device);
    const session = yield* companion(device, { onMessage: () => {}, onDisconnect: () => {} }).pipe(
      Effect.mapError(asFailure),
    );
    yield* claim(session.radioId);
    return session;
  });
  yield* Effect.addFinalizer(() =>
    Effect.forEach(
      Array.from(live.values()),
      (entry) =>
        disconnected(entry).pipe(
          Effect.catch((error) => Effect.logError('station cleanup failed', error.code)),
        ),
      { discard: true },
    ),
  );
  return {
    refresh: (key: string) => Effect.flatMap(selected(key), refresh),
    list: describe,
    roomRole: (radio: string, key: string) => live.get(radio)?.session.rooms.role(key) ?? null,
    selected,
    inspectIdentity: (id: string) =>
      admission.withPermit(
        Effect.scoped(
          Effect.gen(function* () {
            const active = Array.from(live.values()).find((entry) => entry.device.device_id === id);
            const session = active?.session ?? (yield* maintenanceDevice(id));
            return { radio_id: session.radioId, device_id: id };
          }),
        ),
      ),
    restoreIdentity: (
      radio: string,
      device: string,
      destination: string,
      key: Buffer,
      arm: () => Promise<void>,
    ) =>
      admission.withPermit(
        Effect.scoped(
          Effect.gen(function* () {
            const entry = Array.from(live.values()).find((e) => e.device.device_id === device);
            if (
              (live.has(radio) && live.get(radio) !== entry) ||
              (radio !== destination && live.has(destination))
            )
              return yield* new StationFailure({
                code: 'conflict',
                message:
                  'select the bound device and disconnect any other companion using the backup identity',
              });
            const session = entry?.session ?? (yield* maintenanceDevice(device));
            if (session.radioId !== radio)
              return yield* new StationFailure({
                code: 'conflict',
                message: 'device identity changed; inspect this device again',
              });
            if (destination !== radio) {
              const claim = yield* acquireClaims();
              yield* claim(destination);
            }
            const restore = stationIO(() => session.identity.restore(destination, key, arm));
            yield* entry ? entry.settingsLane.withPermit(restore) : restore;
            if (entry) yield* disconnected(entry);
            yield* stationIO(() => store.verifyDeviceRadio(device, destination));
            return { radio_id: destination, device_id: device, verified: true };
          }),
        ),
      ),
    current: (entry: ConnectedRadio) => !entry.closing && live.get(entry.session.radioId) === entry,
    connect: (device: StationDevice) => admission.withPermit(connect(device)),
    disconnect: (key: string) => admission.withPermit(Effect.flatMap(selected(key), disconnected)),
  };
});
