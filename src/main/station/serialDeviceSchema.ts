/** Preserve previously pinned TCP radio keys when adding native serial endpoints. */
export const serialDeviceSchema = `
      ALTER TABLE device RENAME TO device_v3;
      CREATE TABLE device (
        device_id TEXT PRIMARY KEY, host TEXT, port INTEGER, path TEXT, radio_id TEXT,
        UNIQUE(host,port), UNIQUE(path),
        CHECK((host IS NOT NULL AND port IS NOT NULL AND path IS NULL) OR
              (host IS NULL AND port IS NULL AND path IS NOT NULL))
      ) STRICT;
      INSERT INTO device(device_id,host,port,radio_id)
        SELECT device_id,host,port,radio_id FROM device_v3;
      DROP TABLE device_v3;
      PRAGMA user_version=4;
    `;
