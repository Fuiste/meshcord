import type { StatementSync } from 'node:sqlite';

import { computeChannelIdentityKey, isChannelIdentityKey } from '../../shared/channelIdentityKey';
import { meshcoreHashtagKey } from './meshcoreFrames';

/** A mention supplies a candidate spelling. Only the archived name-and-key digest can confirm it. */
export function restoreImportedHashtagNames(
  sql: (query: string) => StatementSync,
  source: string,
  radio: string,
) {
  if (!/^[a-f0-9]{64}$/.test(source)) return;
  const prefix = 'legacy:' + source + ':';
  const targets = new Set<string>();
  for (const row of sql(`
    SELECT DISTINCT substr(fingerprint,-16) AS key FROM conversation c
    WHERE radio_id=? AND kind='channel' AND active=0 AND fingerprint GLOB ?
    AND NOT EXISTS (SELECT 1 FROM legacy_channel_name n
      WHERE n.radio_id=c.radio_id AND n.legacy_key=substr(c.fingerprint,-16))`).iterate(
    radio,
    prefix + '?'.repeat(16),
  )) {
    if (isChannelIdentityKey(row.key)) targets.add(row.key);
  }
  if (!targets.size) return;

  const names = new Map<string, string | null>();
  const seen = new Set<string>();
  for (const row of sql(`
    SELECT m.text FROM migration_message i JOIN message m ON m.message_id=i.message_id
    WHERE i.source_id=? AND i.radio_id=? AND i.view GLOB 'ch:[0-9]*' AND instr(m.text,'#')>0
  `).iterate(source, radio)) {
    if (typeof row.text !== 'string') continue;
    for (const [tag] of row.text.matchAll(/#[\p{L}\p{M}\p{N}_-]+/gu)) {
      if (Buffer.byteLength(tag) > 31 || seen.has(tag)) continue;
      if (seen.size < 1024) seen.add(tag);
      const key = computeChannelIdentityKey('meshcore', tag, meshcoreHashtagKey(tag));
      if (targets.has(key)) {
        const previous = names.get(key);
        names.set(key, previous === undefined || previous === tag ? tag : null);
      }
    }
  }

  const rename =
    sql(`UPDATE conversation SET name=coalesce(?, 'channel ' || channel_index) || ' (imported)'
    WHERE radio_id=? AND kind='channel' AND active=0 AND fingerprint=?`);
  for (const [key, name] of names) rename.run(name, radio, prefix + key);
}
