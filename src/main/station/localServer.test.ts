import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { requestLocalStation } from './localClient';
import {
  endpointFilename,
  localSocketPath,
  readLocalDescriptor,
  runtimeDirectory,
  stationHostname,
} from './localEndpoint';
import { acquireLocalStation, startLocalStation, StationAlreadyRunningError } from './localServer';

describe('local station transport', { timeout: 30000 }, () => {
  let root: string;
  let profile: string;
  const stations: { close(): Promise<void> }[] = [];
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'meshcord-ipc-'));
    profile = join(root, 'station');
  });
  afterEach(async () => {
    await Promise.all(stations.splice(0).map((station) => station.close()));
    await rm(root, { recursive: true, force: true });
  });

  it('authenticates before dispatch, streams a response, and releases the application exactly once', async () => {
    const close = vi.fn(() => Promise.resolve());
    let notifyDisconnect!: () => void;
    const disconnected = new Promise<void>((resolve) => {
      notifyDisconnect = resolve;
    });
    const handler = vi.fn((request: IncomingMessage, response: ServerResponse) => {
      if (request.url === '/v1/events') {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write('id: 1\n\n');
        response.once('close', notifyDisconnect);
      } else {
        request.pipe(response);
      }
    });
    const station = await acquireLocalStation(profile, () => Promise.resolve({ handler, close }));
    stations.push(station);
    const directory = runtimeDirectory(profile);
    const descriptor = await readLocalDescriptor(directory);
    const unauthenticated = await new Promise<IncomingMessage>((resolve, reject) => {
      const req = httpsRequest(
        {
          hostname: stationHostname,
          socketPath: localSocketPath(directory, descriptor.generation),
          ca: descriptor.certificate,
          agent: false,
          path: '/v1/snapshot',
        },
        resolve,
      );
      req.once('error', reject);
      req.end();
    });
    expect(unauthenticated.statusCode).toBe(401);
    expect(JSON.parse(await text(unauthenticated))).toMatchObject({ code: 'unauthorized' });
    expect(handler).not.toHaveBeenCalled();

    const response = await requestLocalStation(profile, '/v1/commands', {
      method: 'POST',
      body: '{"value":1}',
    });
    expect(response.statusCode).toBe(200);
    expect(await text(response)).toBe('{"value":1}');
    const abort = new AbortController();
    const stream = await requestLocalStation(profile, '/v1/events', { signal: abort.signal });
    expect(stream.headers['content-type']).toBe('text/event-stream');
    abort.abort();
    await disconnected;
    const contender = vi.fn(() => Promise.resolve({ handler, close }));
    await expect(acquireLocalStation(profile, contender)).rejects.toBeInstanceOf(
      StationAlreadyRunningError,
    );
    expect(contender).not.toHaveBeenCalled();
    await Promise.all([station.close(), station.close()]);
    expect(close).toHaveBeenCalledTimes(1);
    await expect(access(join(directory, endpointFilename))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it('rejects the wrong server identity before sending HTTP credentials or data', async () => {
    let received = 0;
    const other = join(root, 'other');
    stations.push(
      await startLocalStation(profile, (_request, response) => {
        received++;
        response.end();
      }),
    );
    stations.push(await startLocalStation(other, (_request, response) => response.end()));
    const path = join(runtimeDirectory(profile), endpointFilename);
    const original = await readLocalDescriptor(runtimeDirectory(profile));
    const otherIdentity = await readLocalDescriptor(runtimeDirectory(other));
    await writeFile(path, JSON.stringify({ ...original, certificate: otherIdentity.certificate }));
    await expect(
      requestLocalStation(profile, '/v1/commands', { method: 'POST', body: 'private' }),
    ).rejects.toMatchObject({
      code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    });
    expect(received).toBe(0);
  });

  it('releases failed startup, recovers a terminated owner and rotates discovery across restarts', async () => {
    await expect(
      acquireLocalStation(profile, () => Promise.reject(new Error('failed setup'))),
    ).rejects.toThrow('failed setup');
    const directory = runtimeDirectory(profile);
    const descriptorPath = join(directory, endpointFilename);
    await expect(access(descriptorPath)).rejects.toMatchObject({ code: 'ENOENT' });
    const child = spawn(
      process.execPath,
      [
        '-e',
        [
          "const { DatabaseSync } = require('node:sqlite');",
          'const lock = new DatabaseSync(process.argv[1]);',
          "lock.exec('BEGIN IMMEDIATE');",
          "process.send('locked');",
          'process.stdin.resume();',
        ].join('\n'),
        join(directory, 'ownership.sqlite'),
      ],
      { stdio: ['pipe', 'ignore', 'inherit', 'ipc'], windowsHide: true },
    );
    const exited = once(child, 'exit');
    try {
      await Promise.race([
        once(child, 'message'),
        exited.then(() => {
          throw new Error('Lock holder exited early');
        }),
      ]);
      await expect(
        startLocalStation(profile, (_request, response) => response.end()),
      ).rejects.toBeInstanceOf(StationAlreadyRunningError);
    } finally {
      child.kill('SIGKILL');
      await exited;
    }
    await writeFile(descriptorPath, '{"stale":true}', { mode: 0o600 });
    const handler: RequestListener = (_request, response) => response.end('ready');
    const first = await startLocalStation(profile, handler);
    stations.push(first);
    const previous = JSON.parse(await readFile(descriptorPath, 'utf8'));
    await first.close();
    stations.push(await startLocalStation(profile, handler));
    const current = await readLocalDescriptor(directory);
    expect(current.generation).not.toBe(previous.generation);
    expect(current.secret).not.toBe(previous.secret);
    expect(await text(await requestLocalStation(profile, '/v1/snapshot'))).toBe('ready');
  });
});
