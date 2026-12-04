import type { StatementSync } from 'node:sqlite';

import type { RadioAccessCommand } from '../../shared/stationRadioAccess';
import { finishCommand, reserveCommand } from './storeControl';
import { StationStoreError } from './storeTypes';

export function radioAccessStore(
  sql: (statement: string) => StatementSync,
  transaction: <A>(run: () => A) => A,
  change: (
    kind: 'contacts.updated' | 'station.updated',
    radio: string,
    conversation: null,
    entity: string,
  ) => void,
) {
  return {
    beginRadioAccess: (cmd: RadioAccessCommand) =>
      transaction(() => {
        const key =
          cmd.kind === 'contact.permission'
            ? [cmd.peer_key, cmd.expected_flags, cmd.permission, cmd.allowed]
            : [cmd.expected_revision];
        const result = reserveCommand(
          sql,
          cmd.command_id,
          JSON.stringify([cmd.kind, cmd.radio_id, ...key]),
        );
        if (
          result.created &&
          cmd.kind === 'contact.permission' &&
          !sql('SELECT 1 FROM contact WHERE radio_id=? AND public_key=? AND active=1').get(
            cmd.radio_id,
            cmd.peer_key,
          )
        )
          throw new StationStoreError('not_found', 'refresh the selected contact first');
        return result;
      }),
    finishRadioAccess: (cmd: RadioAccessCommand, flags?: number) =>
      transaction(() => {
        let result;
        if (cmd.kind === 'contact.permission') {
          if (flags === undefined)
            throw new StationStoreError('invalid_input', 'contact write lacks confirmed flags');
          sql('UPDATE contact SET flags=? WHERE radio_id=? AND public_key=?').run(
            flags,
            cmd.radio_id,
            cmd.peer_key,
          );
          change('contacts.updated', cmd.radio_id, null, cmd.peer_key);
          result = { radio_id: cmd.radio_id, public_key: cmd.peer_key, flags, verified: true };
        } else {
          change('station.updated', cmd.radio_id, null, cmd.radio_id);
          result = { radio_id: cmd.radio_id, state: 'accepted', reboot_required: true };
        }
        finishCommand(sql, cmd.command_id, { state: 'complete', result });
        return result;
      }),
  };
}
