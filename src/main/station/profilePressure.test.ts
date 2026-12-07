import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { build } from 'esbuild';
import { expect, it } from 'vitest';

import { encodeData, envelopeText } from '../../shared/meshcordMedia/wire';
import { startStationStoreWorker } from './storeWorker';

it('resumes an interrupted import while readers, live messages, a dm ack and a media packet share the worker', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'meshcord-import-pressure-'));
  const database = join(directory, 'station.sqlite');
  const worker = join(directory, 'store.cjs');
  const radio = '11'.repeat(32),
    peer = '22'.repeat(32),
    capture = randomUUID();
  const count = 8192,
    source = '33'.repeat(32);
  let store: Awaited<ReturnType<typeof startStationStoreWorker>> | undefined;
  try {
    await mkdir(join(directory, 'imports'));
    const donor = new DatabaseSync(join(directory, 'imports', capture + '.sqlite'));
    const hash = createHash('sha256').update(source);
    let digest: string;
    try {
      donor.exec(
        'CREATE TABLE capture(seq INTEGER PRIMARY KEY,kind,source_key,radio_id,record); CREATE TABLE manifest(json); BEGIN',
      );
      const insert = donor.prepare("INSERT INTO capture VALUES(?,'messages',?,?,?)");
      for (let i = 1; i <= count; i++) {
        const record = JSON.stringify({
          payload: 'history ' + String(i),
          channel_idx: 4,
          channel_key: 'old',
          radio_node_id: 1,
          sender_id: 2,
          timestamp: i,
        });
        insert.run(i, String(i), radio, record);
        hash.update(JSON.stringify(['messages', String(i), radio, record]));
      }
      digest = hash.digest('hex');
      donor
        .prepare('INSERT INTO manifest VALUES(?)')
        .run(JSON.stringify({ source_id: source, capture_id: capture, digest }));
      donor.exec('COMMIT');
    } finally {
      donor.close();
    }
    const command = {
      kind: 'profile.apply' as const,
      capture_id: capture,
      command_id: randomUUID(),
      digest,
    };
    await build({
      entryPoints: [resolve('src/main/station/storeWorkerEntry.ts')],
      platform: 'node',
      format: 'cjs',
      bundle: true,
      outfile: worker,
    });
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
    const result = await applied;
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
}, 45000);
