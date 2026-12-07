import { mkdtemp, rm } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { stationQuery } from './clientApi';
import { runStationCli } from './cliRunner';
import { createDesktopClient } from './desktopClient';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import type { StationConversation } from './storeTypes';

vi.mock('electron', () => ({ app: { isPackaged: false } }));

it('retries a repaired connection and reconciles a lost send after either client restarts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'mesh-receipt-'));
  const profile = join(root, 'field'),
    worker = join(root, 'store.cjs');
  vi.stubEnv('MESHCORD_STATION_HOME', root);
  vi.stubEnv('MESHCORD_CLIENT_HOME', join(root, 'client'));
  const companion = await startMeshcoreRadio();
  let plugged = false,
    dropResponse = false;
  const port = createServer((socket) => {
    if (!plugged) {
      socket.destroy();
      return;
    }
    const radio = createConnection(companion.port, '127.0.0.1');
    socket.on('error', () => radio.destroy());
    radio.on('error', () => socket.destroy());
    socket.on('close', () => radio.destroy());
    radio.on('close', () => socket.destroy());
    socket.pipe(radio).pipe(socket);
  });
  const desktop = () =>
    createDesktopClient(
      async () => {},
      () => profile,
    );
  const cli = async (...args: string[]) => {
    const out = new PassThrough(),
      err = new PassThrough();
    let result = '';
    out.on('data', (chunk: Buffer) => {
      result += chunk.toString();
    });
    err.resume();
    const code = await runStationCli(['--profile', 'field', '--json', ...args], {
      out,
      err,
      signal: new AbortController().signal,
      workerPath: worker,
    });
    return { code, value: result ? (JSON.parse(result) as unknown) : null };
  };
  let owner: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  try {
    await new Promise<void>((resolve) => port.listen(0, '127.0.0.1', resolve));
    const address = port.address();
    if (!address || typeof address === 'string') throw new Error('missing fixture port');
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      platform: 'node',
      format: 'cjs',
      bundle: true,
    });
    owner = await acquireLocalStation(profile, async () => {
      const app = await openStationApplication(profile, worker);
      return {
        close: app.close,
        handler(req, res) {
          if (dropResponse && req.url === '/v1/commands' && req.method === 'POST') {
            dropResponse = false;
            res.end = () => {
              res.destroy();
              return res;
            };
          }
          app.handler(req, res);
        },
      };
    });
    const { device_id } = await stationQuery<{ device_id: string }>(profile, '/v1/commands', {
      method: 'POST',
      body: JSON.stringify({
        kind: 'radio.add_tcp',
        command_id: 'add',
        host: '127.0.0.1',
        port: address.port,
      }),
    });
    const connect = { kind: 'radio.connect' as const, device_id };
    await expect(
      desktop().command('field', { ...connect, command_id: 'desktop-before' }),
    ).rejects.toThrow();
    expect((await cli('radio', 'connect', device_id)).code).not.toBe(0);
    plugged = true;
    await desktop().command('field', { ...connect, command_id: 'desktop-after' });
    expect((await cli('radio', 'connect', device_id)).code).toBe(0);
    const conversation = (
      await stationQuery<{ conversations: StationConversation[] }>(profile, '/v1/conversations')
    ).conversations[0];
    const chat = {
      kind: 'chat.send' as const,
      radio_id: conversation.radio_id,
      conversation_id: conversation.conversation_id,
      text: 'same intentional text',
    };
    dropResponse = true;
    await expect(
      desktop().command('field', { ...chat, command_id: 'desktop-lost' }),
    ).rejects.toThrow(/response lost/);
    const restarted = desktop();
    expect(await restarted.pendingCommands('field')).toMatchObject([
      {
        intent: { command_id: 'desktop-lost' },
        receipt: {
          status: 'complete',
          operation_id: expect.any(String),
          message_id: expect.any(String),
        },
      },
    ]);
    await expect(
      restarted.command('field', { ...chat, command_id: 'blind-retry' }),
    ).rejects.toThrow(/review pending/);
    await restarted.dismissCommand('field', 'desktop-lost');
    dropResponse = true;
    expect(
      (
        await cli(
          'chat',
          'send',
          chat.conversation_id,
          '--radio',
          chat.radio_id,
          '--text',
          chat.text,
        )
      ).code,
    ).toBe(6);
    const recovery = await cli('operation', 'pending');
    expect(recovery.value).toMatchObject([
      {
        intent: { kind: 'chat.send' },
        receipt: { status: 'complete', operation_id: expect.any(String) },
      },
    ]);
    expect(JSON.stringify(recovery.value)).not.toContain(chat.text);
    await vi.waitFor(() => {
      expect(companion.channelSends).toHaveLength(2);
    });
  } finally {
    await owner?.close();
    await companion.close();
    await new Promise<void>((resolve) =>
      port.close(() => {
        resolve();
      }),
    );
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  }
}, 60_000);
