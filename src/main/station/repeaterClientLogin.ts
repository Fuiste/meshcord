import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';

import { Option, Schema } from 'effect';

import {
  RepeaterCredentialLogin,
  type RepeaterCredentialLoginResult,
  RepeaterOperation,
} from '../../shared/stationRepeater';
import { stationQuery } from './clientApi';
import { repeaterClientVault, validateRepeaterKeys } from './repeaterClientVault';

export async function loginWithRepeaterCredential(
  profile: string,
  stationDirectory: string,
  radio: string,
  peer: string,
  input: RepeaterCredentialLogin,
  signal?: AbortSignal,
): Promise<RepeaterCredentialLoginResult> {
  validateRepeaterKeys(radio, peer);
  const options = Schema.decodeUnknownOption(RepeaterCredentialLogin)(input, {
    onExcessProperty: 'error',
  });
  if (Option.isNone(options)) throw new Error('invalid repeater login options');
  const vault = repeaterClientVault(profile);
  const secret =
    input.mode === 'saved'
      ? await vault.read(radio, peer, input.role)
      : Buffer.from(input.password, 'utf8');
  // A replayed successful operation cannot authenticate a newly supplied password.
  const command_id = randomUUID();
  const target = { command_id, radio_id: radio, peer_key: peer };
  const timeout = AbortSignal.timeout(75_000);
  const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    if (!secret.length || secret.length > 15 || secret.includes(0))
      throw new Error('a saved repeater password must fit 1–15 utf-8 bytes');
    await stationQuery(stationDirectory, '/v1/repeaters/credentials', {
      method: 'POST',
      signal: stop,
      body: JSON.stringify({ ...target, password: secret.toString('utf8') }),
    });
    const receipt = await stationQuery<{ operation_id: string }>(stationDirectory, '/v1/commands', {
      method: 'POST',
      signal: stop,
      body: JSON.stringify({ ...target, kind: 'repeater.login' }),
    });
    if (receipt.operation_id !== command_id) throw new Error('unexpected repeater login receipt');
    for (;;) {
      const operation = Schema.decodeUnknownSync(RepeaterOperation)(
        await stationQuery(stationDirectory, '/v1/repeaters/operations/' + command_id, {
          signal: stop,
        }),
      );
      if (operation.operation_id !== command_id)
        throw new Error('unexpected repeater login receipt');
      if (operation.state === 'failed')
        throw new Error(operation.message ?? 'repeater login failed');
      if (operation.state === 'complete') {
        const confirmed = Schema.decodeUnknownSync(
          Schema.Struct({ role: Schema.Literals(['admin', 'readonly', 'readwrite']) }),
        )(operation.result);
        const result = { operation_id: command_id, role: confirmed.role };
        if (input.mode === 'saved') return result;
        const role = confirmed.role === 'admin' ? 'admin' : 'guest';
        try {
          await vault.save(radio, peer, role, secret);
          return { ...result, remembered: true };
        } catch {
          // catch-no-log-ok: the client reports a storage failure separately from remote login.
          return { ...result, remembered: false };
        }
      }
      await delay(600, undefined, { signal: stop });
    }
  } finally {
    secret.fill(0);
  }
}
