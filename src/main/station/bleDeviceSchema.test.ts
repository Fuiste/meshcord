import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { initializeStore } from './storeSchema';

it('preserves the pinned owners of existing USB and TCP endpoints when Bluetooth addresses are added', () => {
  const db = new DatabaseSync(':memory:');
  const key = 'ac'.repeat(32);
  try {
    db.exec(
      'CREATE TABLE device(device_id TEXT PRIMARY KEY,host TEXT,port INTEGER,path TEXT,radio_id TEXT,UNIQUE(host,port),UNIQUE(path)) STRICT;PRAGMA user_version=9',
    );
    const insert = db.prepare('INSERT INTO device VALUES(?,?,?,?,?)');
    insert.run('old-serial', null, null, 'fixture-port', key);
    insert.run('old-tcp', 'fixture.invalid', 9000, null, null);
    initializeStore(db, 'synthetic-generation');
    expect(
      db
        .prepare('SELECT device_id,host,port,path,address,radio_id FROM device ORDER BY device_id')
        .all(),
    ).toEqual([
      {
        device_id: 'old-serial',
        host: null,
        port: null,
        path: 'fixture-port',
        address: null,
        radio_id: key,
      },
      {
        device_id: 'old-tcp',
        host: 'fixture.invalid',
        port: 9000,
        path: null,
        address: null,
        radio_id: null,
      },
    ]);
    const add = db.prepare('INSERT INTO device(device_id,address,radio_id) VALUES(?,?,?)');
    add.run('ble', '001122334455', null);
    expect(() => add.run('another', '001122334455', key)).toThrow(/UNIQUE/);
  } finally {
    db.close();
  }
});
