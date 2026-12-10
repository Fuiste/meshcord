import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { build } from 'esbuild';
import { expect, it, onTestFailed } from 'vitest';

import { encodeData, envelopeText } from '../../shared/meshcordMedia/wire';
import { writeCapture } from './fixtures/profileCapture';
import { startStationStoreWorker } from './storeWorker';

// The timeout covers two worker starts, durable import batches and 80 live writes on a shared disk.
it('resumes an interrupted import while readers, live messages, a dm ack and a media packet share the worker', async () => {
  const start = performance.now();
  const milestones: Record<string, number> = {};
  const mark = (phase: string) => {
    milestones[phase] = Math.round(performance.now() - start);
  };
  const report = () => {
    console.info('import pressure milestones (elapsed ms)', milestones);
  };
  onTestFailed(report);
  const directory = await mkdtemp(join(tmpdir(), 'meshcord-import-pressure-'));
  const database = join(directory, 'station.sqlite');
  const worker = join(directory, 'store.cjs');
  const radio = '11'.repeat(32),
    peer = '22'.repeat(32);
  const count = 8192,
    source = '33'.repeat(32);
  let store: Awaited<ReturnType<typeof startStationStoreWorker>> | undefined;
  try {
    const command = writeCapture(directory, source, (add) => {
      for (let i = 1; i <= count; i++) {
        add('messages', String(i), radio, {
          payload: 'history ' + String(i),
          channel_idx: 4,
          channel_key: 'old',
          radio_node_id: 1,
          sender_id: 2,
          timestamp: i,
        });
      }
    });
    const capture = command.capture_id;
    await build({
      entryPoints: [resolve('src/main/station/storeWorkerEntry.ts')],
      platform: 'node',
      format: 'cjs',
      bundle: true,
      outfile: worker,
    });
    mark('fixture ready');
    store = await startStationStoreWorker(database, worker);
    const interrupted = store.applyProfile(command);
    const close = store.close();
    await expect(interrupted).rejects.toThrow();
    await close;
    store = undefined;
    const progress = new DatabaseSync(join(directory, 'imports', capture + '.prepared.sqlite'), {
      readOnly: true,
    });
    try {
      const copied = Number(progress.prepare('SELECT count(*) AS n FROM prepared').get()?.n);
      expect(copied).toBeGreaterThan(0);
      expect(copied).toBeLessThan(count);
    } finally {
      progress.close();
    }
    mark('partial import verified');
    store = await startStationStoreWorker(database, worker);
    const db = store;
    expect((await db.profileArchiveIndex()).rows).toHaveLength(0);
    const { conversation_id } = await db.saveChannel({
      radio_id: radio,
      channel_index: 0,
      fingerprint: 'fixture',
      name: 'public',
    });
    const receive = (i: number, text: string) =>
      db.receive({
        conversation_id,
        frame_id: 'frame-' + String(i),
        sender: 'peer',
        text,
        timestamp: i,
      });
    await receive(
      0,
      envelopeText({
        kind: 'photo',
        sid: 111,
        mode: 40,
        packets: 1,
        measure: 1,
        caption: 'fixture',
      }),
    );
    const artifact = (await db.mediaList(conversation_id)).artifacts[0];
    await db.reserveMedia({
      kind: 'media.fetch',
      command_id: 'fetch',
      radio_id: radio,
      artifact_id: artifact.artifact_id,
      allow_cleartext: false,
    });
    await db.reconcileContacts(radio, [
      { public_key: peer, name: 'fixture peer', type: 1, flags: 0, last_advert_seconds: 10 },
    ]);
    const direct = await db.openDirect(radio, peer);
    const { operation } = await db.accept({
      kind: 'chat.send',
      command_id: 'direct',
      radio_id: radio,
      conversation_id: direct.conversation_id,
      text: 'fixture',
    });
    await db.claimHandoff(operation.operation_id);
    await db.reserveDirectReceipt(operation.operation_id, 'session');
    await db.bindDirectReceipt(operation.operation_id, 'session', 17, 2000);
    mark('station reopened and live traffic ready');

    const applied = db.applyProfile(command);
    const readers = Promise.allSettled(
      Array.from({ length: 128 }, (_, i) =>
        db.history(i % 2 ? direct.conversation_id : conversation_id),
      ),
    );
    const burst = Promise.all(
      Array.from({ length: 80 }, (_, i) => receive(i + 1, 'burst ' + String(i))),
    );
    const [pressure, , ack] = await Promise.all([
      readers,
      burst,
      db.hearDirectAck(radio, 'session', 17, 200, 100),
      db.mediaFrame(radio, conversation_id, encodeData(111, 0, Buffer.from([1, 2, 3]))),
    ]);
    expect(pressure.filter((row) => row.status === 'rejected')).toHaveLength(64);
    expect(ack?.state).toBe('acknowledged');
    expect((await db.mediaContent(artifact.artifact_id)).body_base64).toBe('AQID');
    mark('concurrent traffic verified');
    const result = await applied;
    mark('import published');
    expect(result).toMatchObject({ added: count, conflicts: 0 });
    expect(await db.applyProfile(command)).toEqual(result);
    const live = await db.history(conversation_id);
    expect(live.messages).toHaveLength(81);
    expect(new Set(live.messages.map((m) => m.text))).toEqual(
      new Set([
        envelopeText({
          kind: 'photo',
          sid: 111,
          mode: 40,
          packets: 1,
          measure: 1,
          caption: 'fixture',
        }),
        ...Array.from({ length: 80 }, (_, i) => 'burst ' + String(i)),
      ]),
    );
    expect((await db.diagnostics()).counts?.messages).toBe(count + 82);
    const check = new DatabaseSync(database, { readOnly: true });
    try {
      expect(check.prepare('SELECT count(*) AS n FROM migration_run').get()?.n).toBe(1);
      expect(check.prepare('SELECT count(*) AS n FROM operation').get()?.n).toBe(1);
    } finally {
      check.close();
    }
  } finally {
    await store?.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 });
  }
  mark('cleanup complete');
  if (performance.now() - start > 30_000) report();
}, 120_000);
