import { DatabaseSync } from 'node:sqlite';

import { expect, it } from 'vitest';

import { serialDeviceSchema } from './serialDeviceSchema';

it('migrates an existing TCP registration and pinned identity before storing serial paths', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(
      'CREATE TABLE device(device_id TEXT PRIMARY KEY,host TEXT NOT NULL,port INTEGER NOT NULL,radio_id TEXT,UNIQUE(host,port)) STRICT; PRAGMA user_version=3;',
    );
    const key = 'aa'.repeat(32);
    db.prepare('INSERT INTO device VALUES(?,?,?,?)').run('known', 'radio.local', 5000, key);
    db.exec(serialDeviceSchema);
    expect(db.prepare('SELECT * FROM device').get()).toEqual({
      device_id: 'known',
      host: 'radio.local',
      port: 5000,
      path: null,
      radio_id: key,
    });
    const save = db.prepare('INSERT INTO device(device_id,path) VALUES(?,?)');
    save.run('usb', 'COM43');
    expect(() => save.run('duplicate', 'COM43')).toThrow();
    expect(() =>
      db
        .prepare('INSERT INTO device(device_id,host,port,path) VALUES(?,?,?,?)')
        .run('mixed', 'radio', 5000, 'other'),
    ).toThrow();
    expect(db.prepare('PRAGMA user_version').get()?.user_version).toBe(4);
    expect(db.prepare('SELECT count(*) AS count FROM device').get()?.count).toBe(2);
  } finally {
    db.close();
  }
});
