import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { expect, it, vi } from 'vitest';

import { runStationCli } from './cliRunner';
import { startLocalStation } from './localServer';
import { stationDirectory } from './profile';

it('distinguishes offline, denied, conflicting, incompatible, interrupted and unconfirmed commands', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-cli-status-')),
    sink = new PassThrough();
  let output = '';
  sink.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  vi.stubEnv('MESHCORD_STATION_HOME', root);
  vi.stubEnv('MESHCORD_CLIENT_HOME', join(root, 'client'));
  const profile = 'fixture';
  const radio = 'a9'.repeat(32),
    args = [
      'chat',
      'send',
      'thread',
      '--radio',
      radio,
      '--text',
      'fixture',
      '--command-id',
      'same-command',
    ];
  const run = (argv: string[], signal = new AbortController().signal) =>
    runStationCli(['--profile', profile, ...argv], {
      out: sink,
      err: sink,
      workerPath: 'fixture-worker',
      signal,
    });
  let station: Awaited<ReturnType<typeof startLocalStation>> | undefined;
  let version = 2,
    mode: 'denied' | 'conflict' | 'lost' | 'interrupted' = 'denied',
    handoffs = 0;
  const watching = new AbortController();
  const sending = new AbortController();
  try {
    expect(await run(args)).toBe(4);
    station = await startLocalStation(stationDirectory(profile), (req, res) => {
      res.setHeader('content-type', 'application/json');
      if (req.url?.startsWith('/v1/snapshot')) {
        res.end(JSON.stringify({ api_version: version, cursor: 'cx', radios: [] }));
        return;
      }
      if (req.url?.startsWith('/v1/events')) {
        res.setHeader('content-type', 'text/event-stream');
        res.flushHeaders();
        setImmediate(() => {
          watching.abort();
        });
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/commands/same-command/receipt') {
        res.end(
          JSON.stringify({
            command_id: 'same-command',
            status: 'complete',
            operation_id: 'original',
            evidence: 'listening',
          }),
        );
        return;
      }
      handoffs++;
      if (mode === 'interrupted') {
        req.resume();
        req.once('end', () => {
          sending.abort();
        });
        return;
      }
      if (mode === 'lost') {
        req.resume();
        req.once('end', () => req.socket.destroy());
        return;
      }
      if (mode === 'denied') {
        res.writeHead(401);
        res.end(JSON.stringify({ code: 'unauthorized', message: 'fixture' }));
        return;
      }
      res.writeHead(409);
      res.end(JSON.stringify({ error: { code: 'conflict', message: 'fixture' } }));
    });
    expect(await run(args)).toBe(7);
    expect(await run(['serve'])).toBe(7);
    expect(handoffs).toBe(0);
    version = 1;
    expect(await run(['serve'])).toBe(0);
    expect(await run(args)).toBe(3);
    mode = 'conflict';
    expect(await run(args)).toBe(5);
    mode = 'lost';
    expect(await run(args)).toBe(6);
    output = '';
    expect(await run(['operation', 'pending', '--json'])).toBe(0);
    expect(JSON.parse(output)).toMatchObject([
      { receipt: { command_id: 'same-command', operation_id: 'original', evidence: 'listening' } },
    ]);
    expect(handoffs).toBe(3);
    expect(await run(['operation', 'dismiss', 'same-command'])).toBe(0);
    mode = 'interrupted';
    expect(await run(args, sending.signal)).toBe(6);
    expect(await run(args, AbortSignal.abort())).toBe(130);
    expect(await run(['chat', 'watch', '--ndjson'], watching.signal)).toBe(130);
  } finally {
    await station?.close();
    sink.destroy();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
}, 30000);
