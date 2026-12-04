import type { StatementSync } from 'node:sqlite';

import type { IdentityCommand } from '../../shared/stationIdentity';
import { finishCommand, reserveCommand } from './storeControl';
import { StationStoreError } from './storeTypes';

export const identitySchema = `
 CREATE TABLE identity_restore(device_id TEXT PRIMARY KEY REFERENCES device,command_id TEXT NOT NULL UNIQUE REFERENCES control,
 prior_pin TEXT NOT NULL, prior_key TEXT NOT NULL, desired_key TEXT NOT NULL) STRICT;
 PRAGMA user_version=17;`;
type Restore = Extract<IdentityCommand, { kind: 'identity.restore' }>;
export function identityStore(
  sql: (text: string) => StatementSync,
  transaction: <A>(f: () => A) => A,
) {
  const pending = (device: string) =>
    sql('SELECT * FROM identity_restore WHERE device_id=?').get(device);
  return {
    beginIdentity: (cmd: IdentityCommand) =>
      transaction(() =>
        reserveCommand(
          sql,
          cmd.command_id,
          JSON.stringify([
            cmd.kind,
            cmd.radio_id,
            ...(cmd.kind === 'identity.restore' ? [cmd.device_id, cmd.backup_radio_id] : []),
          ]),
        ),
      ),
    armIdentity: (cmd: Restore) => {
      transaction(() => {
        const pin = sql('SELECT radio_id FROM device WHERE device_id=?').get(
          cmd.device_id,
        )?.radio_id;
        if (
          typeof pin !== 'string' ||
          (pin !== cmd.radio_id && pin !== cmd.backup_radio_id) ||
          pending(cmd.device_id)
        )
          throw new StationStoreError(
            'conflict',
            'device pin changed or another identity restoration awaits readback',
          );
        sql('INSERT INTO identity_restore VALUES(?,?,?,?,?)').run(
          cmd.device_id,
          cmd.command_id,
          pin,
          cmd.radio_id,
          cmd.backup_radio_id,
        );
      });
    },
    /** Commit the observed outcome before applying the normal endpoint identity check. */
    reconcile(device: string, observed: string) {
      const row = pending(device);
      if (!row) return;
      if (observed !== row.prior_key && observed !== row.desired_key)
        throw new StationStoreError(
          'conflict',
          'the restored device reported an unexpected full public key',
        );
      if (
        sql('SELECT radio_id FROM device WHERE device_id=?').get(device)?.radio_id !== row.prior_pin
      )
        throw new StationStoreError('conflict', 'device pin changed during identity restoration');
      if (observed === row.desired_key) {
        sql('UPDATE device SET radio_id=? WHERE device_id=?').run(observed, device);
        finishCommand(sql, String(row.command_id), {
          state: 'complete',
          result: { radio_id: observed, device_id: device, verified: true },
        });
      } else
        finishCommand(sql, String(row.command_id), {
          state: 'failed',
          code: 'conflict',
          message: 'companion retained its previous identity',
        });
      sql('DELETE FROM identity_restore WHERE device_id=?').run(device);
    },
    failIdentity: (
      cmd: IdentityCommand,
      code: Parameters<typeof finishCommand>[2]['code'],
      message: string,
    ) => {
      transaction(() => {
        if (
          cmd.kind === 'identity.restore' &&
          pending(cmd.device_id)?.command_id === cmd.command_id
        ) {
          if (code !== 'conflict' && code !== 'invalid_input') return;
          sql('DELETE FROM identity_restore WHERE command_id=?').run(cmd.command_id);
        }
        finishCommand(sql, cmd.command_id, { state: 'failed', code, message });
      });
    },
  };
}
