import type { StatementSync } from 'node:sqlite';

import { isChannelIdentityKey } from '../../shared/channelIdentityKey';

type Sql = (query: string) => StatementSync;

export const profileChannelNamesSchema = `
  CREATE TABLE legacy_channel_name(
    radio_id TEXT NOT NULL, legacy_key TEXT NOT NULL, name TEXT NOT NULL,
    PRIMARY KEY(radio_id,legacy_key,name)
  ) STRICT;
  PRAGMA user_version=19;
`;

function observedName(sql: Sql, radio: string, legacyKey: unknown): string | null {
  if (!isChannelIdentityKey(legacyKey)) return null;
  const row = sql(
    'SELECT MIN(name) AS name FROM legacy_channel_name WHERE radio_id=? AND legacy_key=? HAVING COUNT(*)=1',
  ).get(radio, legacyKey);
  return row ? String(row.name) : null;
}

function importedName(name: string | null, slot: number) {
  return (name ?? 'channel ' + String(slot)) + ' (imported)';
}

export function importedChannelName(sql: Sql, radio: string, legacyKey: unknown, slot: number) {
  return importedName(observedName(sql, radio, legacyKey), slot);
}

/** Apply verified radio observations to historical titles, including channels that moved slots. */
export function rememberLegacyChannelName(
  sql: Sql,
  radio: string,
  legacyKey: string | undefined,
  name: string,
  changed: (conversation: string) => void,
) {
  if (!isChannelIdentityKey(legacyKey) || !name.trim()) return;
  const added = sql('INSERT OR IGNORE INTO legacy_channel_name VALUES(?,?,?)').run(
    radio,
    legacyKey,
    name.trim(),
  );
  if (!added.changes) return;
  const verified = observedName(sql, radio, legacyKey);
  // Imported fingerprints contain the 64-hex donor id and its original channel key.
  const pattern = 'legacy:' + '?'.repeat(64) + ':' + legacyKey;
  const matches = sql(
    "SELECT conversation_id,channel_index,name FROM conversation WHERE radio_id=? AND kind='channel' AND active=0 AND fingerprint GLOB ?",
  ).all(radio, pattern);
  for (const row of matches) {
    const title = importedName(verified, Number(row.channel_index));
    if (row.name === title) continue;
    sql('UPDATE conversation SET name=? WHERE conversation_id=?').run(title, row.conversation_id);
    changed(String(row.conversation_id));
  }
}
