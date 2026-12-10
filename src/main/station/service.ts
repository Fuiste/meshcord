import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { Context, Effect, Layer, PubSub } from 'effect';

import { STATION_API_VERSION, type StationCommand } from '../../shared/stationContract';
import { normalizeAnalyzerUrl, previewAnalyzer } from './analyzerCoreScope';
import { startAnalyzerSources } from './analyzerService';
import { resolveBluetoothHandle, StationBluetooth } from './bluetoothProvider';
import { makeBoards } from './boardService';
import { asFailure, StationFailure, stationIO } from './failure';
import { makeHostCredentials } from './hostCredentials';
import { makeIdentities } from './identityService';
import { makeMediaCommands, startPhotoDownloads } from './mediaService';
import { validateMeshcoreTcpTarget } from './meshcoreLink';
import { makeOutbox } from './outbox';
import { makeRadioAccess } from './radioAccessService';
import { makeRadioRegistry } from './radios';
import { makeRepeaters } from './repeaterService';
import { makeRooms } from './roomService';
import { roomVault } from './roomVault';
import { makeScheduledBroadcasts } from './scheduleService';
import { StationSerial } from './serialProvider';
import { makeSettings } from './settingsService';
import type { StationConversation } from './storeTypes';
import { startStationStoreWorker, type StationStoreClient } from './storeWorker';

export const makeStation = Effect.fn('Station.initialize')(function* (
  store: StationStoreClient,
  profileDirectory: string,
) {
  // A signal wakes readers. Rows and cursors live in SQLite so a dropped wake loses no data.
  const wake = yield* PubSub.sliding<undefined>(1);
  yield* Effect.addFinalizer(() => PubSub.shutdown(wake));
  const changed = () => {
    PubSub.publishUnsafe(wake, undefined);
  };
  const radios = yield* makeRadioRegistry(store, changed, profileDirectory);
  const bluetoothProvider = yield* StationBluetooth;
  const serialProvider = yield* StationSerial;
  const submit = makeOutbox(store, radios, changed);
  const media = makeMediaCommands(store, radios, submit, changed);
  yield* startPhotoDownloads(store, radios, media);
  const signalAnalyzerConfig = yield* startAnalyzerSources(store, changed);
  const analyzerConfigChanged = Effect.sync(() => {
    signalAnalyzerConfig();
    changed();
  });
  const board = yield* makeBoards(store, radios, changed);
  const credentials = yield* makeHostCredentials();
  const radioAccess = makeRadioAccess(store, radios, changed);
  const identities = makeIdentities(store, radios, profileDirectory);
  const rooms = yield* makeRooms(store, radios, changed, credentials, roomVault(profileDirectory));
  const repeaters = yield* makeRepeaters(store, radios, changed, credentials);
  const settings = makeSettings(store, radios, changed);
  const schedules = yield* makeScheduledBroadcasts(store, radios, submit, changed);
  const inventory = Effect.fn('Station.inventory')(function* () {
    const devices = yield* stationIO(() => store.devices());
    return { devices, radios: radios.list() };
  });
  const membership = (thread: StationConversation) =>
    thread.kind === 'direct' && thread.peer_type === 3
      ? { ...thread, room_role: radios.roomRole(thread.radio_id, thread.peer_key) }
      : thread;
  const conversation = (id: string) =>
    stationIO(() => store.getConversation(id)).pipe(Effect.map(membership));
  const conversations = Effect.fn('Station.conversations')(function* (
    options: { radio_id?: string; limit?: number; after?: string } = {},
  ) {
    const state = yield* stationIO(() => store.snapshot(options));
    return { ...state, conversations: state.conversations.map(membership) };
  });
  const session_id = randomUUID();
  const snapshot = Effect.fn('Station.snapshot')(function* (
    options: { radio_id?: string; limit?: number; after?: string } = {},
  ) {
    return {
      ...(yield* conversations(options)),
      ...(yield* inventory()),
      api_version: STATION_API_VERSION,
      session_id,
      capabilities: [
        'profile.stream.v1',
        'command.receipt.v1',
        'bluetooth.discovery.v1',
        'analyzer.sources.v1',
      ],
    };
  });
  const command = Effect.fn('Station.command')(function* (
    request: StationCommand,
  ): Effect.fn.Return<unknown, StationFailure> {
    const kind = request.kind;
    switch (kind) {
      case 'analyzer.save': {
        const { command_id, source_id, radio_id, name, enabled, bindings } = request;
        const base_url = yield* Effect.try({
          try: () => normalizeAnalyzerUrl(request.base_url),
          catch: asFailure,
        });
        return yield* stationIO(() =>
          store.saveAnalyzerSource(
            { source_id, radio_id, name, base_url, enabled, bindings },
            command_id,
          ),
        ).pipe(Effect.tap(analyzerConfigChanged), Effect.uninterruptible);
      }
      case 'analyzer.remove': {
        return yield* stationIO(() =>
          store.removeAnalyzerSource(request.source_id, request.command_id),
        ).pipe(Effect.tap(analyzerConfigChanged), Effect.uninterruptible);
      }
      case 'incident.note':
      case 'incident.state':
      case 'incident.respond': {
        const result = yield* stationIO(() => store.incidentAction(request));
        changed();
        if ('kind' in result) return yield* submit(result, Effect.void, request.incident_id);
        return result;
      }
      case 'node.pin': {
        const result = yield* stationIO(() => store.nodePin(request));
        changed();
        return result;
      }
      case 'friend.set':
      case 'team.save':
      case 'team.link':
      case 'team.unlink':
      case 'team.remove': {
        const result = yield* stationIO(() => store.directoryCommand(request));
        changed();
        return result;
      }
      case 'schedule.master':
      case 'schedule.save':
      case 'schedule.clear':
      case 'schedule.run_now':
        return yield* schedules.command(request);
      case 'device.configure':
      case 'radio.configure':
      case 'channel.configure':
        return yield* settings.apply(request);
      case 'repeater.login':
      case 'node.telemetry':
      case 'repeater.advert':
      case 'repeater.sync_clock':
      case 'repeater.reboot':
      case 'repeater.access_list':
      case 'repeater.logout':
      case 'repeater.get':
      case 'repeater.set':
      case 'repeater.regions':
      case 'repeater.status':
      case 'repeater.discover':
      case 'repeater.trace':
      case 'repeater.telemetry':
        return yield* repeaters.submit(request);
      case 'contact.permission':
      case 'device.wifi_clear':
        return yield* radioAccess(request);
      case 'identity.backup':
      case 'identity.restore':
        return yield* identities.command(request);
      case 'room.forget':
      case 'room.login':
      case 'room.leave':
        return yield* rooms.submit(request);
      case 'board.enroll':
      case 'board.fetch':
      case 'board.create':
      case 'board.reply':
      case 'board.retry':
        return yield* board(request);
      case 'media.publish':
      case 'media.fetch':
        return yield* media(request);
      case 'media.auto_download': {
        const policy = yield* stationIO(() => store.setMediaAutoDownload(request));
        changed();
        return policy;
      }
      case 'profile.apply': {
        const result = yield* stationIO(() => store.applyProfile(request));
        changed();
        return result;
      }
      case 'chat.send':
      case 'chat.retry':
        return yield* submit(request);
      case 'radio.add_serial':
      case 'radio.add_ble':
      case 'radio.add_bluetooth':
      case 'radio.add_tcp':
      case 'chat.open_direct':
      case 'chat.mute':
      case 'chat.read': {
        if (request.kind === 'radio.add_bluetooth')
          yield* Effect.try({
            try: () => resolveBluetoothHandle(bluetoothProvider, request.endpoint),
            catch: asFailure,
          });
        if (request.kind === 'radio.add_tcp')
          yield* Effect.try({
            try: () => {
              validateMeshcoreTcpTarget(request);
            },
            catch: asFailure,
          });
        const { entry } = yield* stationIO(() => store.applyLocalControl(request, randomUUID()));
        if (entry.state === 'failed')
          return yield* new StationFailure({
            code: entry.code ?? 'internal',
            message: entry.message ?? 'command failed',
          });
        changed();
        return entry.result;
      }
      case 'radio.pair_ble':
      case 'radio.pair_bluetooth':
      case 'radio.connect':
      case 'contacts.refresh':
      case 'contacts.save_advert':
      case 'radio.disconnect': {
        const reserved = yield* stationIO(() => store.beginControl(request));
        if (!reserved.created) {
          if (reserved.entry.state === 'complete') return reserved.entry.result;
          return yield* new StationFailure({
            code: reserved.entry.code ?? 'busy',
            message: reserved.entry.message ?? 'command in progress',
          });
        }
        const execute = Effect.gen(function* () {
          if (request.kind === 'radio.pair_ble' || request.kind === 'radio.pair_bluetooth') {
            const endpoint =
              request.kind === 'radio.pair_ble'
                ? { provider: 'windows', handle: request.address }
                : request.endpoint;
            yield* stationIO((signal) =>
              bluetoothProvider.pair(resolveBluetoothHandle(bluetoothProvider, endpoint), signal),
            );
            return request.kind === 'radio.pair_ble'
              ? { address: request.address, paired: true }
              : { endpoint, paired: true };
          }
          if (request.kind === 'contacts.refresh') return yield* radios.refresh(request.radio_id);
          if (request.kind === 'contacts.save_advert') {
            const raw = yield* stationIO(() =>
              store.contactAdvert(request.radio_id, request.peer_key),
            );
            const entry = yield* radios.selected(request.radio_id);
            const row = yield* stationIO(() =>
              entry.session.saveAdvert(request.radio_id, request.peer_key, raw),
            );
            yield* stationIO(() =>
              store.saveContactReadback(request.radio_id, request.peer_key, row),
            );
            changed();
            return { radio_id: request.radio_id, peer_key: request.peer_key, saved: true };
          }
          if (request.kind === 'radio.disconnect') {
            yield* radios.disconnect(request.radio_id);
            return { radio_id: request.radio_id, connected: false };
          }
          const devices = yield* stationIO(() => store.devices());
          const device = devices.find((item) => item.device_id === request.device_id);
          if (!device)
            return yield* new StationFailure({ code: 'not_found', message: 'unknown device' });
          const id = yield* radios.connect(device);
          yield* rooms.onConnect(id);
          return { radio_id: id, connected: true };
        });
        const result = yield* execute.pipe(
          Effect.tapError((error) =>
            stationIO(() => store.failControl(request.command_id, error.code, error.message)),
          ),
        );
        yield* stationIO(() => store.completeControl(request.command_id, result));
        return result;
      }
      default:
        return yield* new StationFailure({
          code: 'invalid_input',
          message: 'unknown station command ' + String(kind satisfies never),
        });
    }
  }, Effect.uninterruptible);
  const serialPorts = Effect.fn('Station.serialPorts')(function* () {
    return { ports: yield* stationIO(() => serialProvider.list()) };
  });
  const mediaRoute = Effect.fn('Station.mediaRoute')(function* (radio: string) {
    const entry = yield* radios.selected(radio);
    return {
      radio_id: radio,
      ready: yield* stationIO(() => entry.session.mediaRoute()),
      direct_confidentiality: 'unencrypted' as const,
    };
  });
  const bluetoothDiscovery = () => stationIO((signal) => bluetoothProvider.scan(signal));
  const bluetooth = Effect.fn('Station.bluetooth')(function* () {
    if (bluetoothProvider.id !== 'windows') return { devices: [] };
    const { devices } = yield* bluetoothDiscovery();
    return {
      devices: devices.map(({ endpoint, ...device }) => ({ ...device, address: endpoint.handle })),
    };
  });
  return {
    store,
    wake,
    inventory,
    snapshot,
    conversations,
    conversation,
    command,
    serialPorts,
    mediaRoute,
    previewAnalyzer: (address: string) => stationIO((signal) => previewAnalyzer(address, signal)),
    bluetooth,
    bluetoothDiscovery,
    repeaters,
    identities,
    inspectIdentity: radios.inspectIdentity,
    rooms,
    settings,
  };
});

export class Station extends Context.Service<
  Station,
  Effect.Success<ReturnType<typeof makeStation>>
>()('meshcord/Station') {
  static layer(profileDirectory: string, workerPath: string) {
    return Layer.effect(
      Station,
      Effect.gen(function* () {
        const store = yield* Effect.acquireRelease(
          stationIO(() =>
            startStationStoreWorker(join(profileDirectory, 'station.sqlite'), workerPath),
          ),
          (db) => Effect.promise(() => db.close()),
        );
        return yield* makeStation(store, profileDirectory);
      }),
    );
  }
}
