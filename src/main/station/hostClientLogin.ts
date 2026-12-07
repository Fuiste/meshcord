import { randomUUID } from 'node:crypto';

import { Effect, Schema } from 'effect';

import { CommandId } from '../../shared/stationContract';
import { stationQuery } from './clientApi';

const hostOperation = Schema.Struct({
  operation_id: Schema.String,
  state: Schema.Literals(['pending', 'failed', 'complete']),
  result: Schema.Unknown,
  message: Schema.optional(Schema.NullOr(Schema.String)),
});

export async function waitForHostOperation(
  directory: string,
  area: 'rooms' | 'repeaters',
  id: string,
  signal: AbortSignal,
) {
  const wait = Effect.gen(function* () {
    for (;;) {
      const op = yield* Effect.tryPromise({
        try: async (abort) =>
          Schema.decodeUnknownSync(hostOperation)(
            await stationQuery(
              directory,
              '/v1/' + area + '/operations/' + Schema.decodeUnknownSync(CommandId)(id),
              {
                signal: abort,
              },
            ),
          ),
        catch: (cause) => cause,
      });
      if (op.operation_id !== id)
        return yield* Effect.fail(new Error('unexpected host operation receipt'));
      if (op.state === 'failed')
        return yield* Effect.fail(new Error(op.message ?? 'host operation failed'));
      if (op.state === 'complete') return op.result;
      yield* Effect.sleep('600 millis');
    }
  });
  return Effect.runPromise(wait, { signal });
}

interface HostLogin {
  readonly area: 'rooms' | 'repeaters';
  readonly radio: string;
  readonly peer: string;
  readonly secret: Buffer | null;
  readonly commandId?: string;
  readonly verifyPassword?: boolean;
}

/** A caller-supplied id can replay an old grant. Bind new password storage to this login. */
export async function confirmHostLogin(
  directory: string,
  { area, radio, peer, secret, commandId, verifyPassword }: HostLogin,
  signal?: AbortSignal,
) {
  const command_id = commandId ?? randomUUID(),
    target = { command_id, radio_id: radio, peer_key: peer };
  const verification = commandId && verifyPassword ? randomUUID() : undefined;
  const timeout = AbortSignal.timeout(75_000),
    stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const host = area === 'rooms' ? 'room' : 'repeater';
  if (secret)
    await stationQuery(directory, '/v1/' + area + '/credentials', {
      method: 'POST',
      signal: stop,
      body: JSON.stringify({ ...target, password: secret.toString('utf8'), verification }),
    });
  const receipt = await stationQuery<{ operation_id: string }>(directory, '/v1/commands', {
    method: 'POST',
    signal: stop,
    body: JSON.stringify({
      ...target,
      kind: host + '.login',
      ...(secret === null && { credential_mode: 'saved' }),
    }),
  });
  if (receipt.operation_id !== command_id) throw new Error('unexpected ' + host + ' login receipt');
  const confirmed = Schema.decodeUnknownSync(
    Schema.Struct({
      role: Schema.Literals(['admin', 'readonly', 'readwrite']),
      verification: Schema.optional(Schema.String),
    }),
  )(await waitForHostOperation(directory, area, command_id, stop));
  if (verification && confirmed.verification !== verification)
    throw new Error(
      'this command id has an earlier login receipt. the supplied password was not saved.',
    );
  return { operation_id: command_id, role: confirmed.role };
}
