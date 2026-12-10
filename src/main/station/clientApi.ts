import type { IncomingMessage } from 'node:http';

import { Effect } from 'effect';

import {
  checkResponse,
  queryStation,
  readChangePages,
  type StationRequest,
  type StationResponse,
  type StationTransport,
} from '../../shared/stationProtocol';
import { requestLocalStation } from './localClient';

export type { StationChange } from '../../shared/stationEvents';
export { decodeEvent, StationRemoteError } from '../../shared/stationProtocol';
import type { StationChange } from '../../shared/stationEvents';

function responsePort(response: IncomingMessage): StationResponse {
  return {
    statusCode: response.statusCode ?? 0,
    bytes: response,
    close: () => {
      response.destroy();
    },
  };
}
export function checkStationResponse(response: IncomingMessage) {
  return checkResponse(responsePort(response));
}
function localTransport(directory: string): StationTransport {
  return async (path, options) => responsePort(await requestLocalStation(directory, path, options));
}
export function stationQuery<T = unknown>(
  directory: string,
  path: string,
  options: StationRequest = {},
) {
  const effect = queryStation<T>(localTransport(directory), path, options);
  // A flushed command needs the transport's classified result even when the caller cancels.
  return path === '/v1/commands' && options.method === 'POST'
    ? Effect.runPromise(effect)
    : Effect.runPromise(effect, { signal: options.signal });
}
export function stationChangePages(
  directory: string,
  after: string,
  signal: AbortSignal,
  radio?: string,
  notifyAttach = false,
) {
  return readChangePages(localTransport(directory), after, signal, radio, notifyAttach);
}

export async function* stationWatch(
  profileDirectory: string,
  after: string,
  signal: AbortSignal,
  radio?: string,
): AsyncGenerator<StationChange> {
  for await (const page of stationChangePages(profileDirectory, after, signal, radio)) yield* page;
}
