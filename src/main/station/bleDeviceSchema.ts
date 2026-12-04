/** Device addresses select an endpoint. The independent full MeshCore identity stays pinned. */
export const bleDeviceSchema = `
  ALTER TABLE device RENAME TO device_v9;
  CREATE TABLE device (
    device_id TEXT PRIMARY KEY, host TEXT, port INTEGER, path TEXT, address TEXT, radio_id TEXT,
    UNIQUE(host,port), UNIQUE(path), UNIQUE(address),
    CHECK((host IS NOT NULL AND port IS NOT NULL AND path IS NULL AND address IS NULL) OR
          (host IS NULL AND port IS NULL AND path IS NOT NULL AND address IS NULL) OR
          (host IS NULL AND port IS NULL AND path IS NULL AND address IS NOT NULL))
  ) STRICT;
  INSERT INTO device(device_id,host,port,path,radio_id)
    SELECT device_id,host,port,path,radio_id FROM device_v9;
  DROP TABLE device_v9;
  PRAGMA user_version=10;
`;
