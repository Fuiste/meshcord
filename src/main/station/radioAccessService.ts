import { Effect } from 'effect';

import type { RadioAccessCommand } from '../../shared/stationRadioAccess';
import { StationFailure, stationIO } from './failure';
import type { makeRadioRegistry } from './radios';
import type { StationStoreClient } from './storeWorker';

export function makeRadioAccess(
  store: StationStoreClient,
  radios: Effect.Success<ReturnType<typeof makeRadioRegistry>>,
  changed: () => void,
) {
  return Effect.fn('RadioAccess.apply')(function* (command: RadioAccessCommand) {
    const journal = yield* stationIO(() => store.beginRadioAccess(command));
    if (!journal.created) {
      if (journal.entry.state === 'complete') return journal.entry.result;
      return yield* new StationFailure({
        code: journal.entry.code ?? 'outcome_unknown',
        message: journal.entry.message ?? 'radio access change awaits its receipt',
      });
    }
    return yield* Effect.gen(function* () {
      const entry = yield* radios.selected(command.radio_id);
      return yield* entry.settingsLane.withPermit(
        stationIO(async () => {
          const flags =
            command.kind === 'contact.permission'
              ? await entry.session.setContactPermission(command)
              : undefined;
          if (command.kind === 'device.wifi_clear')
            await entry.session.settings.clearWifi(command.expected_revision);
          const receipt = await store.finishRadioAccess(command, flags).catch(() => {
            // catch-no-log-ok The caller needs the radio handoff certainty and can inspect its state.
            throw new StationFailure({
              code: 'outcome_unknown',
              message: 'device acknowledged the change; refresh the radio to inspect its state',
            });
          });
          changed();
          return receipt;
        }),
      );
    }).pipe(
      Effect.tapError((error) =>
        stationIO(() => store.failControl(command.command_id, error.code, error.message)),
      ),
    );
  }, Effect.uninterruptible);
}
