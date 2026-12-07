import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import type { BoardCommand, StationBoardRequest } from '../../shared/stationBoards';
import { stationQuery } from './clientApi';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';

it('keeps board writes scoped to the enrolled host and saves only an authenticated host receipt', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-board-'));
  const dir = join(root, 'field'),
    worker = join(root, 'db.cjs');
  const fixture = await startMeshcoreRadio();
  const host = fixture.addChatContact(51, 'bulletin host');
  fixture.addChatContact(52, 'other host');
  const post = <T>(body: unknown) =>
    stationQuery<T>(dir, '/v1/commands', { method: 'POST', body: JSON.stringify(body) });
  const start = () => acquireLocalStation(dir, () => openStationApplication(dir, worker));
  let owner: Awaited<ReturnType<typeof start>> | undefined;
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      platform: 'node',
      bundle: true,
      format: 'cjs',
    });
    owner = await start();
    const device = await post<{ device_id: string }>({
      kind: 'radio.add_tcp',
      command_id: 'add',
      host: '127.0.0.1',
      port: fixture.port,
    });
    const { radio_id } = await post<{ radio_id: string }>({
      kind: 'radio.connect',
      command_id: 'connect',
      device_id: device.device_id,
    });
    await post({
      kind: 'board.enroll',
      command_id: 'enroll',
      radio_id,
      host_key: host,
      name: 'field board',
    } satisfies BoardCommand);
    const cmd = {
      kind: 'board.create',
      command_id: 'bulletin',
      radio_id,
      host_key: host,
      section: 'bulletin',
      subject: 'trail',
      body: 'bridge open',
    } as const;
    const op = await post<StationBoardRequest>(cmd);
    await vi.waitFor(() => {
      expect(fixture.directSends).toHaveLength(1);
    });
    const page = '/v1/boards/operations/' + op.operation_id;
    expect(await stationQuery(dir, page)).toMatchObject({ state: 'awaiting_receipt' });
    const receipt = Buffer.from(
      JSON.stringify(['saved', 'b', '77', 'field unit', '2026-10-01 10:00:00', 0]),
    ).toString('base64url');
    const frame = 'cc1 ' + op.request_id + ' 1/1 ' + receipt;
    fixture.receiveDirect(52, frame);
    await vi.waitFor(async () => {
      const history = await stationQuery<{ conversations: { preview: string | null }[] }>(
        dir,
        '/v1/conversations',
      );
      expect(history.conversations.some((item) => item.preview === frame)).toBe(true);
    });
    expect(await stationQuery(dir, page)).toMatchObject({ state: 'awaiting_receipt' });
    await owner.close();
    owner = await start();
    expect(await post(cmd)).toMatchObject({ operation_id: op.operation_id, state: 'unconfirmed' });
    await post({ kind: 'radio.connect', command_id: 'reconnect', device_id: device.device_id });
    const retry = await post<StationBoardRequest>({
      kind: 'board.retry',
      command_id: 'repeat',
      radio_id,
      host_key: host,
      operation_id: op.operation_id,
      expected_attempt: 1,
    });
    expect(retry.request_id).toBe(op.request_id);
    await vi.waitFor(() => {
      expect(fixture.directSends).toHaveLength(2);
    });
    fixture.receiveDirect(51, frame);
    await vi.waitFor(async () => {
      expect(await stationQuery(dir, page)).toMatchObject({
        state: 'saved',
        attempt: 2,
        receipt: { entry: 'b:77', body: 'bridge open' },
      });
    });
    expect(await post(cmd)).toMatchObject({ state: 'saved' });
    expect(await stationQuery(dir, '/v1/commands/bulletin/receipt')).toMatchObject({
      operation_id: op.operation_id,
      request_id: op.request_id,
      status: 'complete',
      evidence: 'saved',
    });
    expect(fixture.directSends[0].text).toBe(fixture.directSends[1].text);
  } finally {
    await owner?.close();
    await fixture.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 30 });
  }
}, 45000);
