import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import { restoreRetainedReadings } from './archiveReception';
import { meshcoreSentGroupDigest } from './meshcoreRepeat';
import { openStationStore } from './store';

it('upgrades retained repeat packets using their complete outbound digest and preserves counts on replay', () => {
  const root = mkdtempSync(join(tmpdir(), 'mesh-air-history-'));
  const path = join(root, 'station.sqlite');
  const now = Date.now();
  const radio = '34'.repeat(32);
  const secret = Buffer.alloc(16, 3);
  const stamp = Math.floor(now / 1000);
  const payload = encodeMeshcoreGroupText(secret, stamp, 'Test: field');
  const digest = meshcoreSentGroupDigest(secret, 'Test', 'field', stamp);
  const messageId = 'old-send';
  let db = openStationStore(path, { now: () => now });
  try {
    const channel = db.saveChannel({
      radio_id: radio,
      fingerprint: 'field',
      channel_index: 1,
      name: 'field',
    });
    const op = db.accept({
      kind: 'chat.send',
      command_id: messageId,
      radio_id: radio,
      conversation_id: channel.conversation_id,
      text: 'field',
    }).operation;
    db.bindRepeat(op.operation_id, digest);
    const session = {
      radio_id: radio,
      session_id: 'fixture',
      frequency_hz: 915000000,
      bandwidth_hz: 125000,
    };
    db.instrumentStart(session);
    const record = (at: number, prefix: number[], bytes: Uint8Array, rssi: number) =>
      db.instrumentObserve({
        ...session,
        kind: 'packet',
        observed_at: now + at,
        monotonic_ms: at,
        raw: Buffer.concat([Buffer.from(prefix), bytes]),
        snr_db: -2.5,
        rssi_dbm: rssi,
      });
    record(0, [0x15, 0], payload, -20); // local zero-hop emission
    record(1, [0x15, 1, 0x45], payload, -89);
    record(1, [0x15, 1, 0x45], payload, -89); // replayed observation
    record(2, [0x15, 2, 0x45, 0x46], payload, -93.5);
    record(3, [0x15, 1, 0x45], encodeMeshcoreGroupText(secret, stamp, 'Test: different'), -10);
    db.close();
    const old = new DatabaseSync(path);
    try {
      old.exec('DROP TABLE air_reading; DROP TABLE air_message; PRAGMA user_version=22;');
    } finally {
      old.close();
    }
    db = openStationStore(path);
    const expected = { heard_count: 2, hops: 2, snr_db: -2.5, rssi_dbm: -93.5 };
    expect(db.history(channel.conversation_id).messages[0].reception).toEqual(expected);
    const repeat = new DatabaseSync(path);
    try {
      restoreRetainedReadings(repeat);
    } finally {
      repeat.close();
    }
    expect(db.history(channel.conversation_id).messages[0].reception).toEqual(expected);
  } finally {
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
