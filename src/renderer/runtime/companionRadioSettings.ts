import { Data, Effect } from 'effect';

export interface CompanionRadioSettings {
  freq: number;
  bw: number;
  sf: number;
  cr: number;
  txPower: number;
}

interface RadioSettingsPort {
  setRadioParams: (
    freqKhz: number,
    bandwidthHz: number,
    spreading: number,
    coding: number,
  ) => Promise<unknown>;
  setTxPower: (power: number) => Promise<unknown>;
}

export class RadioSettingsError extends Data.TaggedError('RadioSettingsError')<{
  readonly stage: 'connection' | 'parameters' | 'power';
  readonly message: string;
  readonly cause?: unknown;
}> {}

/** Keep both radio commands bound to the same companion. Publish each acknowledged
 * change separately so a failed power command cannot hide successful tuning. */
export const applyCompanionRadioSettings = Effect.fn('MeshcordCompanion.configureRadio')(function* (
  current: () => RadioSettingsPort | null,
  settings: CompanionRadioSettings,
  accepted: (part: 'parameters' | 'power') => void,
) {
  const radio = current();
  const changed = () =>
    new RadioSettingsError({
      stage: 'connection',
      message: 'The radio connection changed while applying settings.',
    });
  if (!radio) return yield* Effect.fail(changed());
  yield* Effect.tryPromise({
    try: () =>
      radio.setRadioParams(Math.round(settings.freq / 1000), settings.bw, settings.sf, settings.cr),
    catch: (cause) =>
      new RadioSettingsError({
        stage: 'parameters',
        message:
          'Failed to apply radio settings. The device may not support changing radio parameters over this connection.',
        cause,
      }),
  });
  if (current() !== radio) return yield* Effect.fail(changed());
  accepted('parameters');
  yield* Effect.tryPromise({
    try: () => radio.setTxPower(settings.txPower),
    catch: (cause) =>
      new RadioSettingsError({
        stage: 'power',
        message:
          'Failed to set TX power. The device may not support changing it over this connection.',
        cause,
      }),
  });
  if (current() !== radio) return yield* Effect.fail(changed());
  accepted('power');
});
