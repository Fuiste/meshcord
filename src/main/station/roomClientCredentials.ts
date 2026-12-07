import { randomUUID } from 'node:crypto';

import { Schema } from 'effect';

import { RoomClientAction, type RoomClientResult } from '../../shared/stationRoomDesktop';
import { stationQuery } from './clientApi';
import { clientProfileDirectory } from './clientProfile';
import { confirmHostLogin, waitForHostOperation } from './hostClientLogin';
import { roomVault } from './roomVault';
import { type SecretStorage, windowsSecretStorage } from './windowsSecretStorage';

export async function roomClientCredential(
  profile: string,
  directory: string,
  radio: string,
  peer: string,
  input: RoomClientAction,
  signal?: AbortSignal,
  storage: SecretStorage = windowsSecretStorage,
): Promise<RoomClientResult> {
  const action = Schema.decodeUnknownSync(RoomClientAction)(input, { onExcessProperty: 'error' });
  if (!/^[a-f0-9]{64}$/.test(radio) || !/^[a-f0-9]{64}$/.test(peer))
    throw new Error('invalid room identity');
  const client = roomVault(clientProfileDirectory(profile), storage, 'client');
  if (action.kind === 'status') return { saved: (await client.list(radio)).includes(peer) };
  if (action.kind === 'forget') {
    await client.forget(radio, peer);
    return { saved: false };
  }
  if (action.kind === 'migrate') {
    // Only an explicit local v2.1 upgrade opens the old station-owned DPAPI file.
    const source = await roomVault(directory, storage).readVersioned(radio, peer);
    try {
      await client.save(radio, peer, source.password, false);
      const verified = await client.read(radio, peer);
      try {
        if (!verified.equals(source.password))
          throw new Error('the existing client password differs; the station copy was kept');
      } finally {
        verified.fill(0);
      }
    } finally {
      source.password.fill(0);
    }
    const command_id = randomUUID();
    const timeout = AbortSignal.timeout(75_000),
      stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
    const ack = await stationQuery<{ operation_id: string }>(directory, '/v1/commands', {
      method: 'POST',
      signal: stop,
      body: JSON.stringify({
        kind: 'room.forget',
        command_id,
        radio_id: radio,
        peer_key: peer,
        expected_version: source.version,
      }),
    });
    if (ack.operation_id !== command_id) throw new Error('unexpected room migration receipt');
    const result = await waitForHostOperation(directory, 'rooms', command_id, stop);
    Schema.decodeUnknownSync(Schema.Struct({ forgotten: Schema.Literal(true) }))(result);
    return { saved: true, operation_id: command_id };
  }
  if (action.kind === 'saved' && !(await client.list(radio)).includes(peer)) {
    // Existing clients used --saved for a station-owned credential. Keep that upgrade path.
    return {
      ...(await confirmHostLogin(
        directory,
        { area: 'rooms', radio, peer, secret: null, commandId: action.command_id },
        signal,
      )),
      saved: false,
    };
  }
  if (action.kind !== 'saved' && action.kind !== 'remember')
    throw new Error('unknown room client action');
  const secret =
    action.kind === 'remember'
      ? Buffer.from(action.password, 'utf8')
      : await client.read(radio, peer);
  try {
    if (secret.length > 15 || secret.includes(0))
      throw new Error('room password must fit 15 utf-8 bytes');
    const login = await confirmHostLogin(
      directory,
      {
        area: 'rooms',
        radio,
        peer,
        secret,
        commandId: action.command_id,
        verifyPassword: action.kind === 'remember',
      },
      signal,
    );
    if (action.kind === 'remember') {
      try {
        await client.save(radio, peer, secret);
      } catch {
        // catch-no-log-ok The UI and CLI report the successful login separately from failed storage.
        return { ...login, saved: false };
      }
    }
    return { ...login, saved: true };
  } finally {
    secret.fill(0);
  }
}
