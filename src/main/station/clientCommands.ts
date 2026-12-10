import { Effect, Schema } from 'effect';

import { CommandReceipt, type StationCommand } from '../../shared/stationContract';
import { clientIntent, type PendingCommand } from '../../shared/stationIntent';
import { stationQuery, StationRemoteError } from './clientApi';
import { clientIntentJournal, type IntentJournal } from './clientIntentJournal';

const io = <A>(work: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: work,
    catch: (error) => (error instanceof Error ? error : new Error('client command failed')),
  });

export function stationCommands(
  directory: string,
  client: 'desktop' | 'cli',
  journal: IntentJournal = clientIntentJournal(directory, client),
  query = stationQuery,
) {
  const send = Effect.fn('ClientCommands.send')(function* (
    command: StationCommand,
    explicitId = false,
    callerSignal?: AbortSignal,
  ) {
    const submit = io((signal) =>
      query(directory, '/v1/commands', {
        method: 'POST',
        body: JSON.stringify(command),
        signal: callerSignal ? AbortSignal.any([callerSignal, signal]) : signal,
      }),
    );
    const intent = clientIntent(command);
    if (!intent) return yield* submit;
    if (!explicitId) {
      const pending = yield* io(() => journal.pending());
      const unresolved = pending.find(
        (entry) =>
          entry.command_id !== intent.command_id &&
          entry.kind === intent.kind &&
          entry.radio_id === intent.radio_id &&
          entry.target === intent.target,
      );
      if (unresolved)
        return yield* Effect.fail(
          new StationRemoteError(
            'outcome_unknown',
            'review pending command ' + unresolved.command_id + ' before starting another attempt',
          ),
        );
    }
    // Let the authenticated transport classify an interruption after flush. Interrupting the
    // enclosing fiber first would discard its evidence and could report a successful cli exit.
    const created = yield* io(async () => {
      callerSignal?.throwIfAborted();
      return journal.remember(intent);
    });
    const result = yield* submit.pipe(
      Effect.tapError((error) =>
        created &&
        ((error instanceof StationRemoteError &&
          !['busy', 'outcome_unknown', 'internal'].includes(error.code)) ||
          error.name === 'AbortError' ||
          ('code' in error && ['ENOENT', 'ECONNREFUSED'].includes(String(error.code))))
          ? io(() => journal.forget(intent.command_id))
          : Effect.void,
      ),
    );
    yield* io(() => journal.forget(intent.command_id));
    return result;
  });
  const recover = Effect.fn('ClientCommands.recover')(function* () {
    const pending = yield* io(() => journal.pending());
    return yield* Effect.forEach(
      pending,
      (intent) =>
        io(async (signal): Promise<PendingCommand> => {
          const value = await query(
            directory,
            '/v1/commands/' + encodeURIComponent(intent.command_id) + '/receipt',
            { signal },
          );
          const receipt = Schema.decodeUnknownSync(CommandReceipt)(value);
          if (receipt.command_id !== intent.command_id)
            throw new Error('unexpected station receipt');
          return { intent, receipt };
        }).pipe(Effect.catch(() => Effect.succeed({ intent, receipt: null }))),
      { concurrency: 4 },
    );
  });
  return {
    send: (command: StationCommand, explicitId = false, signal?: AbortSignal) =>
      Effect.runPromise(send(command, explicitId, signal)),
    recover: (signal?: AbortSignal) => Effect.runPromise(recover(), { signal }),
    dismiss: (id: string) => journal.forget(id),
  };
}
