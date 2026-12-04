import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { scopeRecovery } from './channelScope';
import { stationQuery } from './clientApi';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import { openStationStore } from './store';

it('keeps concurrent sends in their chosen region and repairs an interrupted restore before the next handoff', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-scope-')),
    profile = join(root, 'field'),
    worker = join(root, 'worker.cjs');
  const radio = await startMeshcoreRadio();
  const start = () => acquireLocalStation(profile, () => openStationApplication(profile, worker));
  let server: Awaited<ReturnType<typeof start>> | undefined;
  const post = <T>(cmd: unknown) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(cmd) });
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      bundle: true,
      platform: 'node',
      format: 'cjs',
    });
    server = await start();
    const { device_id } = await post<{ device_id: string }>({
      kind: 'radio.add_tcp',
      command_id: 'add',
      host: '127.0.0.1',
      port: radio.port,
    });
    const connect = (command_id: string) =>
      post<{ radio_id: string }>({ kind: 'radio.connect', device_id, command_id });
    const { radio_id } = await connect('first');
    const snap = await stationQuery<{ conversations: { conversation_id: string }[] }>(
      profile,
      '/v1/snapshot',
    );
    const conversation_id = snap.conversations[0].conversation_id;
    const cmd = (command_id: string, channel_scope?: string) => ({
      kind: 'chat.send',
      command_id,
      radio_id,
      conversation_id,
      text: command_id,
      channel_scope,
    });
    const hash = createHash('sha256').update('#valley').digest('hex').slice(0, 32);
    await Promise.all([
      post(cmd('region', '#valley')),
      post(cmd('wide', 'unscoped')),
      post(cmd('ordinary')),
    ]);
    await vi.waitFor(() => {
      expect(radio.sentScopes).toHaveLength(3);
    });
    const pairs = Object.fromEntries(
      radio.channelSends.map((v, i) => [v.text, radio.sentScopes[i]]),
    );
    expect(pairs).toEqual({ region: hash, wide: 'unscoped', ordinary: 'default' });
    await expect(post(cmd('region', 'unscoped'))).rejects.toMatchObject({ code: 'conflict' });
    radio.rejectScope(true);
    const denied = await post<{ operation_id: string }>(cmd('unsupported', '#valley'));
    await vi.waitFor(async () => {
      expect(await stationQuery(profile, '/v1/operations/' + denied.operation_id)).toMatchObject({
        state: 'failed',
      });
    });
    expect(radio.sentScopes).toHaveLength(3);
    radio.rejectScope(false);
    radio.dropNextScopeReset();
    await post(cmd('lost-restore', '#valley'));
    await vi.waitFor(() => {
      expect(radio.sentScopes).toHaveLength(4);
    });
    await server.close();
    server = undefined;
    expect(await scopeRecovery(profile).pending(radio_id)).toBe(true);
    server = await start();
    await connect('second');
    expect(await scopeRecovery(profile).pending(radio_id)).toBe(false);
    await post(cmd('after-reconnect'));
    await vi.waitFor(() => {
      expect(radio.sentScopes).toHaveLength(5);
    });
    expect(radio.sentScopes.at(-1)).toBe('default');
  } finally {
    await server?.close();
    await radio.close();
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60000);

it('recovers the selected scope when explicitly retrying a quiet message', async () => {
  let time = 1000;
  const root = await mkdtemp(join(tmpdir(), 'meshcord-scope-retry-')),
    db = openStationStore(join(root, 'test.sqlite'), { now: () => time });
  try {
    const radio_id = 'aa'.repeat(32),
      { conversation_id } = db.saveChannel({
        radio_id,
        channel_index: 0,
        name: 'field',
        fingerprint: 'bb'.repeat(32),
      });
    const { operation } = db.accept({
      kind: 'chat.send',
      command_id: 'one',
      radio_id,
      conversation_id,
      channel_scope: '#pines',
      text: 'test',
    });
    expect(db.claimHandoff(operation.operation_id)).toMatchObject({ channel_scope: '#pines' });
    db.transition(operation.operation_id, 'listening');
    time += 120_000;
    db.transition(operation.operation_id, 'quiet');
    const retry = db.accept({
      kind: 'chat.retry',
      command_id: 'two',
      radio_id,
      message_id: operation.message_id,
      expected_attempt: 1,
    });
    expect(db.claimHandoff(retry.operation.operation_id)).toMatchObject({
      channel_scope: '#pines',
      attempt: 2,
    });
    expect(db.history(conversation_id).messages[0]).toMatchObject({ channel_scope: '#pines' });
  } finally {
    db.close();
    await rm(root, { recursive: true, force: true });
  }
});
