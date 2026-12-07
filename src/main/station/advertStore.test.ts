import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { advertWindow } from './advertStore';
import { revertPublication } from './fixtures/version25Timeline';
import { openStationStore } from './store';
import { verifiedAdvert } from './verifiedAdvert';

function contactSigner() {
  const pair = generateKeyPairSync('ed25519'),
    key = pair.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return {
    peer: key.toString('hex'),
    frame(name: string, timestamp = 100) {
      const seconds = Buffer.alloc(4);
      seconds.writeUInt32LE(timestamp);
      const data = Buffer.concat([Buffer.from([0x81]), Buffer.from(name)]);
      const signature = sign(null, Buffer.concat([key, seconds, data]), pair.privateKey);
      return Buffer.concat([Buffer.from([0x11, 0]), key, seconds, signature, data]);
    },
  };
}
it('recovers a still-retained signed packet in a version-27 database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meshcord-advert-migration-')),
    file = join(dir, 'station.sqlite');
  const origin = {
    radio_id: '99'.repeat(32),
    session_id: 'migration',
    frequency_hz: null,
    bandwidth_hz: null,
  };
  const signer = contactSigner(),
    raw = signer.frame('retained');
  try {
    const db = openStationStore(file);
    try {
      db.instrumentStart(origin);
      db.instrumentObserve({
        ...origin,
        kind: 'packet',
        observed_at: Date.now(),
        monotonic_ms: 100,
        snr_db: 1,
        rssi_dbm: -88,
        raw,
      });
    } finally {
      db.close();
    }
    const old = new DatabaseSync(file);
    try {
      revertPublication(old);
      old.exec(
        "DROP TABLE heard_advert; DELETE FROM contact WHERE sync_token='heard'; PRAGMA user_version=27;",
      );
    } finally {
      old.close();
    }
    const restored = openStationStore(file);
    try {
      expect(Buffer.from(restored.contactAdvert(origin.radio_id, signer.peer)!)).toEqual(raw);
    } finally {
      restored.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it('only offers scoped signed adverts; duplicate sightings preserve the directory revision', () => {
  let at = 100000000;
  const radio = '11'.repeat(32),
    other = '22'.repeat(32),
    session_id = 'test';
  const db = openStationStore(':memory:', { now: () => at });
  const signer = contactSigner(),
    second = contactSigner(),
    kept = contactSigner(),
    stock = contactSigner();
  const frame = signer.frame('valley');
  function hear(bytes: Buffer) {
    db.instrumentObserve({
      radio_id: radio,
      session_id,
      kind: 'packet',
      observed_at: ++at,
      monotonic_ms: at,
      rssi_dbm: -90,
      snr_db: 1,
      raw: bytes,
    });
  }
  try {
    db.instrumentStart({ radio_id: radio, session_id, frequency_hz: null, bandwidth_hz: null });
    const bad = Buffer.from(frame);
    bad[40] ^= 1;
    hear(bad);
    expect(db.contacts(radio, { inventory: 'heard' }).contacts).toHaveLength(0);
    expect(verifiedAdvert(frame.subarray(0, -4))).toBeUndefined();
    hear(frame);
    expect(db.contacts(radio, { inventory: 'heard' }).contacts).toMatchObject([
      { name: 'valley', active: false, saveable_advert: true, heard_advert: true },
    ]);
    expect(db.contacts(radio, { inventory: 'archive' }).contacts).toHaveLength(0);
    const revision = db.snapshot({ radio_id: radio }).directory_revision;
    hear(frame);
    expect(db.snapshot({ radio_id: radio }).directory_revision).toBe(revision);
    expect(Buffer.from(db.contactAdvert(radio, signer.peer)!)).toEqual(frame);
    expect(() => db.contactAdvert(other, signer.peer)).toThrow();
    hear(signer.frame('another name', 100));
    expect(db.contact(radio, signer.peer).saveable_advert).toBeUndefined();
    expect(() => db.contactAdvert(radio, signer.peer)).toThrow();
    hear(signer.frame('valley', 101));
    expect(db.contact(radio, signer.peer).saveable_advert).toBe(true);
    hear(second.frame('second'));
    hear(kept.frame('keep me'));
    hear(stock.frame('stock'));
    db.directoryCommand({
      kind: 'friend.set',
      command_id: 'keep',
      radio_id: radio,
      peer_key: kept.peer,
      pinned: true,
    });
    db.reconcileContacts(radio, [
      { public_key: stock.peer, type: 1, flags: 0, name: 'stock', last_advert_seconds: 100 },
    ]);
    at += advertWindow + 1;
    expect(() => db.contactAdvert(radio, signer.peer)).toThrow();
    hear(Buffer.from([0x05, 0]));
    expect(() => db.contact(radio, signer.peer)).toThrow();
    expect(() => db.contact(radio, second.peer)).toThrow();
    expect(db.contacts(radio, { inventory: 'archive' }).contacts).toMatchObject([
      { public_key: kept.peer, favorite: true },
    ]);
    expect(db.contact(radio, stock.peer)).toMatchObject({ active: true });
  } finally {
    db.close();
  }
});
