import { createHash } from 'node:crypto';

import { Effect } from 'effect';

import { isDeviceSecret } from '../../shared/stationDeviceSetting';
import type { SettingsCommand } from '../../shared/stationSettings';
import { asFailure, StationFailure, stationIO } from './failure';
import type { SettingsProjection } from './meshcoreSettings';
import type { ConnectedRadio, makeRadioRegistry } from './radios';
import type { StationStoreClient } from './storeWorker';

export function makeSettings(
  store: StationStoreClient,
  radios: Effect.Success<ReturnType<typeof makeRadioRegistry>>,
  changed: () => void,
) {
  function projection(entry: ConnectedRadio): SettingsProjection {
    return async (channels) => {
      if (!radios.current(entry))
        throw new StationFailure({ code: 'conflict', message: 'Radio session changed' });
      const saved = await store.reconcileChannels(
        entry.session.radioId,
        channels.map((c) => ({
          radio_id: entry.session.radioId,
          channel_index: c.slot,
          name: c.name,
          fingerprint: c.fingerprint,
          legacy_key: c.legacyKey,
        })),
      );
      entry.channels.clear();
      for (const c of saved) entry.channels.set(c.channel_index, c);
      changed();
    };
  }
  const read = Effect.fn('RadioSettings.read')(function* (id: string) {
    const entry = yield* radios.selected(id);
    return yield* entry.settingsLane.withPermit(
      stationIO(async () => {
        const { frequencyHz, bandwidthHz } = entry.session;
        const result = await entry.session.settings.read(projection(entry));
        if (
          frequencyHz !== entry.session.frequencyHz ||
          bandwidthHz !== entry.session.bandwidthHz
        ) {
          entry.coverageEpoch++;
          entry.instrument.pause();
          await entry.instrument.retune();
        }
        return result;
      }),
    );
  });
  const apply = Effect.fn('RadioSettings.apply')(function* (command: SettingsCommand) {
    const keys = [...new Set([...Object.keys(command), ...Object.keys(command.change)])].sort();
    // PINs and passwords have too little entropy for a persisted command fingerprint.
    // Reusing this id returns the first receipt, even if a different credential is supplied.
    const request =
      command.kind === 'device.configure' && isDeviceSecret(command.change.key)
        ? { ...command, change: { key: command.change.key } }
        : command;
    const digest = createHash('sha256').update(JSON.stringify(request, keys)).digest('hex');
    const { created, entry: cached } = yield* stationIO(() =>
      store.beginSettings(command.command_id, digest),
    );
    if (!created) {
      if (cached.state === 'complete') return cached.result;
      return yield* new StationFailure({
        code: cached.code ?? 'busy',
        message: cached.message ?? 'Configuration request is pending',
      });
    }
    const work = Effect.gen(function* () {
      const entry = yield* radios.selected(command.radio_id);
      return yield* entry.settingsLane.withPermit(
        stationIO(async () => {
          let tuning = false;
          try {
            const result = await entry.session.settings.apply(command, projection(entry), () => {
              tuning = true;
              entry.coverageEpoch++;
              entry.instrument.pause();
            });
            if (tuning) await entry.instrument.retune();
            await store.recordStationChange(command.radio_id, entry.device.device_id);
            changed();
            return result;
          } catch (cause) {
            if (tuning && radios.current(entry) && asFailure(cause).code === 'conflict')
              await entry.instrument.retune();
            throw cause;
          }
        }),
      );
    });
    const result = yield* work.pipe(
      Effect.tapError((error) =>
        stationIO(() => store.failControl(command.command_id, error.code, error.message)),
      ),
    );
    yield* stationIO(() => store.completeControl(command.command_id, result));
    return result;
  }, Effect.uninterruptible);
  const device = Effect.fn('RadioSettings.device')(function* (id: string, key: string) {
    const entry = yield* radios.selected(id);
    return yield* entry.settingsLane.withPermit(
      stationIO(() => entry.session.settings.device(key)),
    );
  });
  const revealWifi = Effect.fn('RadioSettings.revealWifi')(function* (id: string) {
    const entry = yield* radios.selected(id);
    return yield* entry.settingsLane.withPermit(
      stationIO(() => entry.session.settings.revealWifi()),
    );
  });
  return { read, apply, device, revealWifi };
}
