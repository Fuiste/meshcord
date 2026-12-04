import { Effect } from 'effect';

import type { IdentityCommand } from '../../shared/stationIdentity';
import { StationFailure, stationIO } from './failure';
import { identityVault } from './identityVault';
import type { makeRadioRegistry } from './radios';
import type { StationStoreClient } from './storeWorker';

export function makeIdentities(
  store: StationStoreClient,
  radios: Effect.Success<ReturnType<typeof makeRadioRegistry>>,
  profile: string,
) {
  const vault = identityVault(profile);
  const command = Effect.fn('Identity.command')(function* (cmd: IdentityCommand) {
    const id = cmd.command_id;
    const receipt = yield* stationIO(() => store.beginIdentity(cmd));
    if (!receipt.created) {
      if (receipt.entry.state === 'complete') return receipt.entry.result;
      return yield* new StationFailure({
        code: receipt.entry.code ?? 'busy',
        message: receipt.entry.message ?? 'identity operation awaits device readback',
      });
    }
    return yield* Effect.gen(function* () {
      if (cmd.kind === 'identity.backup') {
        const entry = yield* radios.selected(cmd.radio_id);
        yield* entry.settingsLane.withPermit(
          stationIO(() => entry.session.identity.backup((key) => vault.save(cmd.radio_id, key))),
        );
        const result = { radio_id: cmd.radio_id, saved: true };
        yield* stationIO(() => store.completeControl(id, result));
        return result;
      }
      return yield* Effect.acquireUseRelease(
        stationIO(() => vault.read(cmd.backup_radio_id)),
        (key) =>
          radios.restoreIdentity(cmd.radio_id, cmd.device_id, cmd.backup_radio_id, key, () =>
            store.armIdentity(cmd),
          ),
        (key) =>
          Effect.sync(() => {
            key.fill(0);
          }),
      );
    }).pipe(
      Effect.tapError((error) =>
        stationIO(() => store.failIdentity(cmd, error.code, error.message)),
      ),
    );
  }, Effect.uninterruptible);
  return { command, list: () => stationIO(vault.list) };
}
