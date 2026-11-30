import type { FloodAttempt, FloodKey, FloodOutcome, FloodRoute } from '../shared/meshcordFlood';
import type { NodeSqliteDB } from './db-compat';

const hexKey = /^[a-f0-9]{64}$/;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const complete = new Set(['heard', 'quiet', 'incomplete']);

function validateKey(key: FloodKey) {
  if (
    !key ||
    !hexKey.test(key.radio) ||
    !Number.isInteger(key.channel) ||
    key.channel < 0 ||
    key.channel > 255 ||
    !Number.isSafeInteger(key.timestamp) ||
    key.timestamp < 0
  )
    throw new Error('invalid meshcord message identity');
}

function validateToken(token: string) {
  if (typeof token !== 'string' || !uuid.test(token))
    throw new Error('invalid meshcord attempt token');
}

export function createFloodJournal(db: NodeSqliteDB) {
  db.execScript(`
    CREATE TABLE IF NOT EXISTS meshcord_channel_floods (
      radio TEXT NOT NULL, channel INTEGER NOT NULL, stamp INTEGER NOT NULL,
      fingerprint TEXT NOT NULL, scope TEXT NOT NULL, wire TEXT NOT NULL, sender INTEGER NOT NULL,
      PRIMARY KEY(radio, channel, stamp)
    );
    CREATE TABLE IF NOT EXISTS meshcord_flood_attempts (
      radio TEXT NOT NULL, channel INTEGER NOT NULL, stamp INTEGER NOT NULL,
      sequence INTEGER NOT NULL, token TEXT NOT NULL UNIQUE, outcome TEXT NOT NULL,
      PRIMARY KEY(radio, channel, stamp, sequence),
      FOREIGN KEY(radio, channel, stamp) REFERENCES meshcord_channel_floods ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS meshcord_flood_air (
      token TEXT NOT NULL, digest TEXT NOT NULL, PRIMARY KEY(digest,token),
      FOREIGN KEY(token) REFERENCES meshcord_flood_attempts(token) ON DELETE CASCADE
    );
    CREATE TRIGGER IF NOT EXISTS meshcord_forget_attempt_air AFTER DELETE ON meshcord_flood_attempts
    BEGIN DELETE FROM meshcord_flood_air WHERE token=OLD.token; END;
    CREATE TRIGGER IF NOT EXISTS meshcord_forget_deleted_channel_message
    AFTER DELETE ON meshcore_messages WHEN OLD.channel_idx >= 0 AND OLD.room_server_id IS NULL
    BEGIN
      DELETE FROM meshcord_flood_attempts WHERE channel=OLD.channel_idx AND stamp=OLD.timestamp
        AND radio IN (SELECT radio FROM meshcord_channel_floods WHERE sender=OLD.sender_id);
      DELETE FROM meshcord_channel_floods WHERE channel=OLD.channel_idx AND stamp=OLD.timestamp AND sender=OLD.sender_id;
    END;
  `);
  const interrupt = () =>
    db
      .prepareOnce(
        "UPDATE meshcord_flood_attempts SET outcome='incomplete' WHERE outcome='listening'",
      )
      .run();
  interrupt();
  const append = db.prepareOnce(`
    INSERT INTO meshcord_flood_attempts(radio,channel,stamp,sequence,token,outcome)
    VALUES(?,?,?,?,?,'listening')
  `);
  const rows = db.prepareOnce(`
    SELECT sequence,outcome,fingerprint AS channelFingerprint FROM meshcord_flood_attempts
    JOIN meshcord_channel_floods USING(radio,channel,stamp)
    WHERE radio=? AND channel=? AND stamp=? ORDER BY sequence
  `);
  return {
    interrupt,
    read(key: FloodKey): FloodAttempt[] {
      validateKey(key);
      return rows.all(key.radio, key.channel, key.timestamp) as FloodAttempt[];
    },
    begin(route: FloodRoute, token: string): void {
      validateKey(route);
      validateToken(token);
      if (
        !hexKey.test(route.channelFingerprint) ||
        typeof route.scope !== 'string' ||
        route.scope.length > 128 ||
        typeof route.wireText !== 'string' ||
        !route.wireText ||
        new TextEncoder().encode(route.wireText).length > 160
      )
        throw new Error('invalid meshcord flood route');
      db.transaction(() => {
        const key = Buffer.from(route.radio, 'hex');
        let sender = 0;
        for (let offset = 0; offset < key.length; offset += 4) sender ^= key.readUInt32LE(offset);
        db.prepareOnce(
          `
          INSERT INTO meshcord_channel_floods VALUES(?,?,?,?,?,?,?)
        `,
        ).run(
          route.radio,
          route.channel,
          route.timestamp,
          route.channelFingerprint,
          route.scope,
          route.wireText,
          sender >>> 0,
        );
        append.run(route.radio, route.channel, route.timestamp, 1, token);
      })();
    },
    claim(key: FloodKey, fingerprint: string, token: string): FloodRoute {
      validateKey(key);
      validateToken(token);
      if (!hexKey.test(fingerprint)) throw new Error('invalid channel fingerprint');
      return db.transaction(() => {
        const last = db
          .prepareOnce(
            `
          SELECT a.sequence, a.outcome, f.wire, f.scope, f.fingerprint
          FROM meshcord_flood_attempts a JOIN meshcord_channel_floods f USING(radio,channel,stamp)
          WHERE a.radio=? AND a.channel=? AND a.stamp=? AND NOT EXISTS (
            SELECT 1 FROM meshcord_flood_attempts seen WHERE seen.radio=a.radio
            AND seen.channel=a.channel AND seen.stamp=a.stamp AND seen.outcome='heard'
          ) ORDER BY a.sequence DESC LIMIT 1
        `,
          )
          .get(key.radio, key.channel, key.timestamp) as
          | { sequence: number; outcome: string; wire: string; scope: string; fingerprint: string }
          | undefined;
        if (last?.outcome !== 'quiet' || last.fingerprint !== fingerprint)
          throw new Error('this message is no longer eligible to re-send on this channel');
        append.run(key.radio, key.channel, key.timestamp, last.sequence + 1, token);
        return { ...key, channelFingerprint: fingerprint, scope: last.scope, wireText: last.wire };
      })();
    },
    finish(token: string, outcome: Exclude<FloodOutcome, 'listening'>): void {
      validateToken(token);
      if (!complete.has(outcome)) throw new Error('invalid flood outcome');
      db.prepareOnce(
        `
        UPDATE meshcord_flood_attempts SET outcome=CASE
          WHEN ?='quiet' AND NOT EXISTS (
            SELECT 1 FROM meshcord_flood_air WHERE token=meshcord_flood_attempts.token
          ) THEN 'incomplete' ELSE ? END
        WHERE token=? AND outcome='listening'
      `,
      ).run(outcome, outcome, token);
    },
    bind(token: string, digests: string[]): void {
      validateToken(token);
      if (
        !Array.isArray(digests) ||
        !digests.length ||
        digests.length > 2 ||
        digests.some((d) => !hexKey.test(d))
      )
        throw new Error('invalid meshcore packet digest');
      db.transaction(() => {
        for (const digest of digests) {
          db.prepareOnce(
            'INSERT OR IGNORE INTO meshcord_flood_air(token,digest) SELECT token,? FROM meshcord_flood_attempts WHERE token=?',
          ).run(digest, token);
          // Same text in the same companion clock second can produce identical packets.
          // Neither attempt can prove zero repeats when a forward cannot distinguish them.
          const candidates = db
            .prepareOnce(
              `
            SELECT attempt.token FROM meshcord_flood_air air
            JOIN meshcord_flood_attempts attempt ON attempt.token=air.token
            JOIN meshcord_flood_attempts origin ON origin.radio=attempt.radio
            WHERE origin.token=? AND air.digest=?
          `,
            )
            .all(token, digest) as { token: string }[];
          if (candidates.length > 1) {
            for (const candidate of candidates)
              db.prepareOnce(
                "UPDATE meshcord_flood_attempts SET outcome='incomplete' WHERE token=? AND outcome IN ('listening','quiet')",
              ).run(candidate.token);
          }
        }
      })();
    },
    heard(radio: string, digest: string): (FloodKey & { token: string }) | null {
      if (!hexKey.test(radio) || !hexKey.test(digest))
        throw new Error('invalid meshcore packet identity');
      const matches = db
        .prepareOnce(
          `SELECT a.radio,a.channel,a.stamp AS timestamp,a.token,a.outcome
        FROM meshcord_flood_air air JOIN meshcord_flood_attempts a USING(token)
        WHERE air.digest=? AND a.radio=? LIMIT 2`,
        )
        .all(digest, radio) as (FloodKey & { token: string; outcome: FloodOutcome })[];
      if (matches.length !== 1 || matches[0].outcome === 'heard') return null;
      const { token, channel, timestamp } = matches[0];
      db.prepareOnce("UPDATE meshcord_flood_attempts SET outcome='heard' WHERE token=?").run(token);
      return { radio, channel, timestamp, token };
    },
  };
}
