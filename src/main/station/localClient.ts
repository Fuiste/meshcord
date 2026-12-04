import type { IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';

import {
  localSocketPath,
  readLocalDescriptor,
  runtimeDirectory,
  stationHostname,
} from './localEndpoint';

export interface LocalRequestOptions {
  readonly method?: 'GET' | 'POST';
  readonly body?: string;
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

  return new Promise((resolve, reject) => {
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
    const deadline = setTimeout(() => request.destroy(new Error('Station did not respond')), 30000);
    deadline.unref();
    request.once('error', (cause) => {
      clearTimeout(deadline);
      reject(cause);
    });
    request.end(options.body);
  });
}
