import type { StatementSync } from 'node:sqlite';

import type { StationCommand, StationFailureCode } from '../../shared/stationContract';
import { bluetoothLocator } from './bluetoothLocator';
import { isNodeObservation, projectNodeReceipt } from './nodeProjection';
import {
  type StationConversation,
  type StationDevice,
  StationStoreError,
  type StoreCommand,
} from './storeTypes';

type Control = Extract<
  Exclude<StationCommand, StoreCommand>,
  {
    kind:
      | 'chat.read'
      | 'chat.mute'
      | 'chat.open_direct'
      | 'contacts.refresh'
      | 'contacts.save_advert'
      | 'radio.add_tcp'
      | 'radio.add_serial'
      | 'radio.add_ble'
      | 'radio.add_bluetooth'
      | 'radio.pair_bluetooth'
      | 'radio.pair_ble'
      | 'radio.connect'
      | 'radio.disconnect'
      | 'room.login'
      | 'room.leave'
      | 'room.forget';
  }
>;
type Remote = Extract<
  Control,
  {
    kind:
      | 'radio.connect'
      | 'radio.disconnect'
      | 'radio.pair_ble'
      | 'radio.pair_bluetooth'
      | 'contacts.refresh'
      | 'contacts.save_advert'
      | 'room.login'
      | 'room.leave'
      | 'room.forget';
  }
>;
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
  openThread: (radio: string, key: string) => StationConversation;
  mute: (conversation: string, radio: string, muted: boolean) => StationConversation;
  markRead: (conversationId: string, messageId: string, radioId: string) => StationConversation;
}

function payload(command: Control) {
  switch (command.kind) {
    case 'chat.mute':
      return JSON.stringify([
        command.kind,
        command.radio_id,
        command.conversation_id,
        command.muted,
      ]);
    case 'room.login':
      return JSON.stringify([
        command.kind,
        command.radio_id,
        command.peer_key,
        ...(command.credential_mode ? [command.credential_mode] : []),
      ]);
    case 'room.forget':
      return JSON.stringify([
        command.kind,
        command.radio_id,
        command.peer_key,
        ...(command.expected_version ? [command.expected_version] : []),
      ]);
    case 'room.leave':
      return JSON.stringify([command.kind, command.radio_id, command.peer_key]);
    case 'chat.open_direct':
      return JSON.stringify([command.kind, command.radio_id, command.peer_key]);
    case 'contacts.refresh':
      return JSON.stringify([command.kind, command.radio_id]);
    case 'contacts.save_advert':
      return JSON.stringify([command.kind, command.radio_id, command.peer_key]);
    case 'radio.add_tcp':
      return JSON.stringify([command.kind, command.host, command.port]);
    case 'radio.add_serial':
      return JSON.stringify([command.kind, command.path]);
    case 'radio.add_ble':
    case 'radio.pair_ble':
      return JSON.stringify([command.kind, command.address]);
    case 'radio.add_bluetooth':
    case 'radio.pair_bluetooth':
      return JSON.stringify([command.kind, command.endpoint.provider, command.endpoint.handle]);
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

export function reserveCommand(
  sql: Dependencies['sql'],
  id: string,
  key: string,
): { created: boolean; entry: ControlEntry } {
  const row = sql(
    'SELECT payload, state, result, code, message FROM control WHERE command_id=?',
  ).get(id);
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
  if (sql('SELECT 1 FROM operation WHERE command_id=?').get(id))
    throw new StationStoreError('conflict', 'Command id was used for a different request');
  sql("INSERT INTO control(command_id,payload,state) VALUES(?,?,'pending')").run(id, key);
  return { created: true, entry: { state: 'pending' } };
}

export function finishCommand(sql: Dependencies['sql'], id: string, entry: ControlEntry) {
  const result = entry.state === 'complete' ? JSON.stringify(entry.result) : null;
  if (result === undefined)
    throw new StationStoreError('invalid_input', 'Control result must be serializable');
  const changed = sql(
    "UPDATE control SET state=?,result=?,code=?,message=? WHERE command_id=? AND state='pending'",
  ).run(entry.state, result, entry.code ?? null, entry.message ?? null, id);
  if (!changed.changes) throw new StationStoreError('conflict', 'Command is not pending');
  return entry;
}

export function makeControlJournal({
  sql,
  transaction,
  register,
  markRead,
  mute,
  openThread,
}: Dependencies) {
  const reserve = (command: Control) => reserveCommand(sql, command.command_id, payload(command));
  const finish = (id: string, entry: ControlEntry) => finishCommand(sql, id, entry);
  function beginControl(command: Remote) {
    return transaction(() => reserve(command));
  }

  function completeControl(id: string, result: unknown) {
    return transaction(() => {
      const entry = finish(id, { state: 'complete', result });
      if (isNodeObservation(result)) {
        const row = sql('SELECT payload FROM control WHERE command_id=?').get(id);
        if (row) projectNodeReceipt(sql, id, String(row.payload), result);
      }
      return entry;
    });
  }

  function failControl(id: string, code: StationFailureCode, message: string) {
    return transaction(() => finish(id, { state: 'failed', code, message }));
  }

  function performLocal(command: Local, deviceId?: string) {
    switch (command.kind) {
      case 'chat.mute':
        return mute(command.conversation_id, command.radio_id, command.muted);
      case 'chat.read':
        return markRead(command.conversation_id, command.message_id, command.radio_id);
      case 'chat.open_direct':
        return openThread(command.radio_id, command.peer_key);
    }
    if (!deviceId) throw new StationStoreError('invalid_input', 'A device id is required');
    switch (command.kind) {
      case 'radio.add_ble':
        return register({ device_id: deviceId, transport: 'ble', address: command.address });
      case 'radio.add_bluetooth':
        return register({
          device_id: deviceId,
          transport: 'ble',
          address: bluetoothLocator(command.endpoint),
        });
      case 'radio.add_serial':
        return register({ device_id: deviceId, transport: 'serial', path: command.path });
      case 'radio.add_tcp':
        return register({ device_id: deviceId, host: command.host, port: command.port });
    }
  }

  function applyLocalControl(command: Local, deviceId?: string) {
    return transaction(() => {
      const reservation = reserve(command);
      if (!reservation.created) return reservation;
      let entry: ControlEntry;
      try {
        const result = performLocal(command, deviceId);
        entry = { state: 'complete', result };
      } catch (error) {
        if (!(error instanceof StationStoreError)) throw error;
        entry = { state: 'failed', code: error.code, message: error.message };
      }
      return { created: true, entry: finish(command.command_id, entry) };
    });
  }

  const beginSettings = (id: string, hash: string) =>
    transaction(() => reserveCommand(sql, id, 'settings:' + hash));
  return { beginControl, completeControl, failControl, applyLocalControl, beginSettings };
}
