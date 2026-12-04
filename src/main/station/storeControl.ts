import type { StatementSync } from 'node:sqlite';

import type { StationCommand, StationFailureCode } from '../../shared/stationContract';
import {
  type StationConversation,
  type StationDevice,
  StationStoreError,
  type StoreCommand,
} from './storeTypes';

type Control = Exclude<StationCommand, StoreCommand>;
type Remote = Extract<Control, { kind: 'radio.connect' | 'radio.disconnect' }>;
type Local = Exclude<Control, Remote>;

export interface ControlEntry {
  state: 'pending' | 'complete' | 'failed';
  result?: unknown;
  code?: StationFailureCode;
  message?: string;
}

interface Dependencies {
  sql: (query: string) => StatementSync;
  transaction: <A>(run: () => A) => A;
  register: (input: StationDevice) => StationDevice;
  markRead: (conversationId: string, messageId: string, radioId: string) => StationConversation;
}

function payload(command: Control) {
  switch (command.kind) {
    case 'radio.add_tcp':
      return JSON.stringify([command.kind, command.host, command.port]);
    case 'radio.add_serial':
      return JSON.stringify([command.kind, command.path]);
    case 'radio.connect':
      return JSON.stringify([command.kind, command.device_id]);
    case 'radio.disconnect':
      return JSON.stringify([command.kind, command.radio_id]);
    case 'chat.read':
      return JSON.stringify([
        command.kind,
        command.radio_id,
        command.conversation_id,
        command.message_id,
      ]);
  }
}

export function makeControlJournal({ sql, transaction, register, markRead }: Dependencies) {
  function reserve(command: Control): { created: boolean; entry: ControlEntry } {
    const key = payload(command);
    const row = sql(
      'SELECT payload, state, result, code, message FROM control WHERE command_id=?',
    ).get(command.command_id);
    if (row) {
      if (row.payload !== key)
        throw new StationStoreError('conflict', 'Command id was used for a different request');
      const state = row.state as ControlEntry['state'];
      if (state === 'complete')
        return {
          created: false,
          entry: { state, result: JSON.parse(String(row.result)) as unknown },
        };
      if (state === 'failed')
        return {
          created: false,
          entry: { state, code: row.code as StationFailureCode, message: String(row.message) },
        };
      return { created: false, entry: { state } };
    }
    if (sql('SELECT 1 FROM operation WHERE command_id=?').get(command.command_id))
      throw new StationStoreError('conflict', 'Command id was used for a different request');
    sql("INSERT INTO control(command_id,payload,state) VALUES(?,?,'pending')").run(
      command.command_id,
      key,
    );
    return { created: true, entry: { state: 'pending' } };
  }

  function finish(id: string, entry: ControlEntry) {
    const result = entry.state === 'complete' ? JSON.stringify(entry.result) : null;
    if (result === undefined)
      throw new StationStoreError('invalid_input', 'Control result must be serializable');
    const changed = sql(
      "UPDATE control SET state=?,result=?,code=?,message=? WHERE command_id=? AND state='pending'",
    ).run(entry.state, result, entry.code ?? null, entry.message ?? null, id);
    if (!changed.changes) throw new StationStoreError('conflict', 'Command is not pending');
    return entry;
  }

  function beginControl(command: Remote) {
    return transaction(() => reserve(command));
  }

  function completeControl(id: string, result: unknown) {
    return transaction(() => finish(id, { state: 'complete', result }));
  }

  function failControl(id: string, code: StationFailureCode, message: string) {
    return transaction(() => finish(id, { state: 'failed', code, message }));
  }

  function applyLocalControl(command: Local, deviceId?: string) {
    return transaction(() => {
      const reservation = reserve(command);
      if (!reservation.created) return reservation;
      let entry: ControlEntry;
      try {
        if (command.kind !== 'chat.read' && !deviceId)
          throw new StationStoreError('invalid_input', 'A device id is required');
        const result =
          command.kind === 'chat.read'
            ? markRead(command.conversation_id, command.message_id, command.radio_id)
            : command.kind === 'radio.add_serial'
              ? register({ device_id: deviceId!, transport: 'serial', path: command.path })
              : register({ device_id: deviceId!, host: command.host, port: command.port });
        entry = { state: 'complete', result };
      } catch (error) {
        if (!(error instanceof StationStoreError)) throw error;
        entry = { state: 'failed', code: error.code, message: error.message };
      }
      return { created: true, entry: finish(command.command_id, entry) };
    });
  }

  return { beginControl, completeControl, failControl, applyLocalControl };
}
