import { UnconfirmedStationCommand } from '../../shared/stationProtocol';

export { UnconfirmedStationCommand } from '../../shared/stationProtocol';
import type { IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import {
  localSocketPath,
  readLocalDescriptor,
  runtimeDirectory,
  stationHostname,
} from './localEndpoint';

export interface LocalRequestOptions {
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
  readonly upload?: { readonly stream: Readable; readonly bytes: number };
  readonly deadlineMs?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/** The caller owns the returned stream and can cancel the entire exchange using its signal. */
export async function requestLocalStation(
  profileDirectory: string,
  path: string,
  options: LocalRequestOptions = {},
): Promise<IncomingMessage> {
  if (!path.startsWith('/v1/') || /[\r\n]/.test(path))
    throw new Error('Invalid station request path');
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    const key = name.toLowerCase();
    if (!['accept', 'last-event-id', 'content-type'].includes(key))
      throw new Error('Unsupported station request header');
    headers[key] = value;
  }
  options.signal?.throwIfAborted();
  const directory = runtimeDirectory(profileDirectory);
  const { generation, certificate, secret } = await readLocalDescriptor(directory);
  headers.authorization = 'Bearer ' + secret;
  if (options.body !== undefined) {
    headers['content-type'] ??= 'application/json';
    headers['content-length'] = String(Buffer.byteLength(options.body));
  }
  if (options.upload) {
    headers['content-type'] = 'application/octet-stream';
    headers['content-length'] = String(options.upload.bytes);
  }

  return new Promise((resolve, reject) => {
    let secured = false;
    const request = httpsRequest(
      {
        hostname: stationHostname,
        servername: stationHostname,
        socketPath: localSocketPath(directory, generation),
        ca: certificate,
        minVersion: 'TLSv1.3',
        rejectUnauthorized: true,
        agent: false,
        method: options.method ?? 'GET',
        path,
        headers,
        signal: options.signal,
      },
      (response) => {
        clearTimeout(deadline);
        resolve(response);
      },
    );
    const deadline = setTimeout(
      () =>
        request.destroy(Object.assign(new Error('Station did not respond'), { code: 'ETIMEDOUT' })),
      options.deadlineMs ?? 30000,
    );
    request.once('socket', (socket) =>
      socket.once('secureConnect', () => {
        secured = true;
      }),
    );
    deadline.unref();
    request.once('error', (cause) => {
      clearTimeout(deadline);
      reject(
        // The peer can already have the body before Node emits 'finish' on a Windows pipe.
        path === '/v1/commands' && options.method === 'POST' && secured && request.writableEnded
          ? new UnconfirmedStationCommand()
          : cause,
      );
    });
    if (options.upload) {
      void pipeline(options.upload.stream, request, { signal: options.signal }).catch(reject);
    } else request.end(options.body);
  });
}
