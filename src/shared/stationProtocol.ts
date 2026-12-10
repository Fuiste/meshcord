import { Effect, Option, Schema } from 'effect';

import { StationErrorBody, type StationFailureCode } from './stationContract';
import { type StationChange, StationCheckpoint, StationEvent } from './stationEvents';

export interface StationRequest {
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}
export interface StationResponse {
  readonly statusCode: number;
  readonly bytes: AsyncIterable<Uint8Array>;
  close(): void;
}
export type StationTransport = (path: string, options: StationRequest) => Promise<StationResponse>;
const asError = (e: unknown) =>
  e instanceof Error ? e : new Error('station transport failed', { cause: e });

/** The client handed a command to authenticated TLS but did not receive its response. */
export class UnconfirmedStationCommand extends Error {
  constructor() {
    super('command response lost. check the original receipt before sending again.');
  }
}

export class StationRemoteError extends Error {
  constructor(
    readonly code: StationFailureCode,
    message: string,
  ) {
    super(message);
  }
}

async function readJson(response: StationResponse): Promise<unknown> {
  const decoder = new TextDecoder();
  const chunks: string[] = [];
  let length = 0;
  for await (const chunk of response.bytes) {
    const bytes: unknown = chunk;
    if (!(bytes instanceof Uint8Array)) throw new Error('invalid station response stream');
    length += bytes.byteLength;
    if (length > 2 * 1024 * 1024) throw new Error('station response exceeds the page limit');
    chunks.push(decoder.decode(bytes, { stream: true }));
  }
  return JSON.parse(chunks.join('') + decoder.decode());
}

export async function checkResponse(response: StationResponse) {
  if (response.statusCode && response.statusCode >= 200 && response.statusCode < 300) return;
  if (response.statusCode === 401 || response.statusCode === 403) {
    throw new StationRemoteError('denied', 'local station authorization required');
  }
  const result = Schema.decodeUnknownOption(StationErrorBody)(await readJson(response));
  if (Option.isSome(result))
    throw new StationRemoteError(result.value.error.code, result.value.error.message);
  throw new Error('station rejected the request');
}

export function queryStation<T = unknown>(
  request: StationTransport,
  path: string,
  options: StationRequest = {},
) {
  return Effect.scoped(
    Effect.gen(function* () {
      const response = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: (signal) =>
            request(path, {
              ...options,
              signal: options.signal ? AbortSignal.any([signal, options.signal]) : signal,
            }),
          catch: asError,
        }),
        (response) =>
          Effect.sync(() => {
            response.close();
          }),
        { interruptible: true },
      );
      return yield* Effect.tryPromise({
        try: async () => {
          await checkResponse(response);
          try {
            return (await readJson(response)) as T;
          } catch (cause) {
            if (path === '/v1/commands' && options.method === 'POST')
              throw new UnconfirmedStationCommand();
            throw cause;
          }
        },
        catch: asError,
      });
    }),
  );
}
export type { StationChange } from './stationEvents';
const change = Schema.decodeUnknownSync(StationEvent);
const checkpoint = Schema.decodeUnknownSync(StationCheckpoint);
export function decodeEvent(data: string, event: string, id: string): StationChange {
  const value: unknown = JSON.parse(data);
  const row =
    event === 'change'
      ? change(value)
      : event === 'checkpoint'
        ? { ...checkpoint(value), kind: 'checkpoint' as const }
        : undefined;
  if (!row || !id || row.cursor !== id)
    throw new Error('invalid station event cursor or event name');
  return row;
}

/** Bound the unconsumed frame. The consumer controls flow by pulling its next item. */
export async function* readChangePages(
  request: StationTransport,
  after: string,
  signal: AbortSignal,
  radio?: string,
  notifyAttach = false,
): AsyncGenerator<StationChange[]> {
  const params = new URLSearchParams({ after });
  if (radio) params.set('radio', radio);
  const response = await request('/v1/events?' + params.toString(), {
    signal,
    headers: { accept: 'text/event-stream' },
  });
  const decoder = new TextDecoder();
  let pending = '';
  let cursor = after;
  try {
    await checkResponse(response);
    if (notifyAttach) yield [{ kind: 'checkpoint', cursor: after }];
    for await (const chunk of response.bytes) {
      const changes: StationChange[] = [];
      pending += decoder.decode(chunk, { stream: true });
      let end: number;
      while ((end = pending.indexOf('\n\n')) >= 0) {
        if (end > 16 * 1024) throw new Error('station event exceeds the size limit');
        const fields = pending.slice(0, end).split('\n');
        pending = pending.slice(end + 2);
        let id = '',
          event = '',
          data = '';
        for (const line of fields) {
          if (line.startsWith('id: ')) id = line.slice(4);
          else if (line.startsWith('event: ')) event = line.slice(7);
          else if (line.startsWith('data: ')) data = line.slice(6);
        }
        if (data) {
          const decoded = decodeEvent(data, event, id);
          if (decoded.cursor === cursor && decoded.kind !== 'checkpoint') continue;
          if (decoded.previous_cursor !== undefined && decoded.previous_cursor !== cursor)
            throw new StationRemoteError(
              'resync_required',
              'station event stream has a cursor gap',
            );
          changes.push(decoded);
          cursor = decoded.cursor;
        }
      }
      if (pending.length > 16 * 1024) throw new Error('station event exceeds the size limit');
      if (changes.length) yield changes;
    }
    if (!signal.aborted) throw new Error('station event stream closed');
  } finally {
    response.close();
  }
}
