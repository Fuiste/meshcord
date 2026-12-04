import type { IncomingMessage } from 'node:http';

import { Option, Schema } from 'effect';

import { StationErrorBody, type StationFailureCode } from '../../shared/stationContract';
import { StationCheckpoint, StationEvent } from '../../shared/stationEvents';
import {
  type LocalRequestOptions,
  requestLocalStation,
  UnconfirmedStationCommand,
} from './localClient';

export class StationRemoteError extends Error {
  constructor(
    readonly code: StationFailureCode,
    message: string,
  ) {
    super(message);
  }
}

async function readJson(response: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  try {
    for await (const chunk of response) {
      const bytes: unknown = chunk;
      if (!(bytes instanceof Uint8Array)) throw new Error('invalid station response stream');
      const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      length += data.length;
      if (length > 2 * 1024 * 1024) throw new Error('station response exceeds the page limit');
      chunks.push(data);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    response.destroy();
  }
}

async function check(response: IncomingMessage) {
  if (response.statusCode && response.statusCode >= 200 && response.statusCode < 300) return;
  if (response.statusCode === 401 || response.statusCode === 403) {
    response.resume();
    throw new StationRemoteError('denied', 'local station authorization required');
  }
  const result = Schema.decodeUnknownOption(StationErrorBody)(await readJson(response));
  if (Option.isSome(result))
    throw new StationRemoteError(result.value.error.code, result.value.error.message);
  throw new Error('station rejected the request');
}

export async function stationQuery<T = unknown>(
  profileDirectory: string,
  path: string,
  options: LocalRequestOptions = {},
): Promise<T> {
  const response = await requestLocalStation(profileDirectory, path, options);
  await check(response);
  try {
    return (await readJson(response)) as T;
  } catch (error) {
    // catch-no-log-ok clients receive a typed ambiguous handoff when an accepted body is lost.
    if (path === '/v1/commands' && options.method === 'POST') throw new UnconfirmedStationCommand();
    throw error;
  }
}

export type StationChange = StationEvent | { kind: 'checkpoint'; cursor: string };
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
export async function* stationWatch(
  profileDirectory: string,
  after: string,
  signal: AbortSignal,
  radio?: string,
): AsyncGenerator<StationChange> {
  const params = new URLSearchParams({ after });
  if (radio) params.set('radio', radio);
  const response = await requestLocalStation(profileDirectory, '/v1/events?' + params.toString(), {
    signal,
    headers: { accept: 'text/event-stream' },
  });
  await check(response);
  response.setEncoding('utf8');
  let pending = '';
  try {
    for await (const chunk of response) {
      pending += String(chunk);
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
        if (data) yield decodeEvent(data, event, id);
      }
      if (pending.length > 16 * 1024) throw new Error('station event exceeds the size limit');
    }
    if (!signal.aborted) throw new Error('station event stream closed');
  } finally {
    response.destroy();
  }
}
