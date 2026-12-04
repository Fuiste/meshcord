import type { StatementSync } from 'node:sqlite';

type Sql = (query: string) => StatementSync;
const fullKey = /^[a-f\d]{64}$/i;

/** The donor's contact book was profile-wide. A cached entry never establishes radio membership. */
export function restoreProfileDirectory(sql: Sql, source: string) {
  const receivers = sql(
    "SELECT DISTINCT radio_id FROM migration_record WHERE source_id=? AND kind='radio_evidence' AND radio_id IS NOT NULL",
  )
    .all(source)
    .map((row) => String(row.radio_id));
  if (!receivers.length) return receivers;
  const put =
    sql(`INSERT INTO contact(radio_id,public_key,name,type,flags,latitude,longitude,last_advert,updated_at,active,sync_token)
    VALUES(?,?,?,?,?,?,?,?,?,0,'import')
    ON CONFLICT(radio_id,public_key) DO UPDATE SET
      latitude=coalesce(contact.latitude,excluded.latitude), longitude=coalesce(contact.longitude,excluded.longitude)`);
  const pin = sql(`INSERT OR IGNORE INTO friend(radio_id,peer_key)
    SELECT ?,? WHERE NOT EXISTS (SELECT 1 FROM control WHERE state='complete' AND
      CASE WHEN json_valid(payload) THEN json_extract(payload,'$.kind')='friend.set'
        AND json_extract(payload,'$.radio_id')=? AND json_extract(payload,'$.peer_key')=? END)`);
  for (const row of sql(
    "SELECT record FROM migration_record WHERE source_id=? AND kind='contacts' ORDER BY seq",
  ).iterate(source)) {
    const p = JSON.parse(String(row.record)) as Record<string, unknown>;
    if (typeof p.public_key !== 'string' || !fullKey.test(p.public_key)) continue;
    const key = p.public_key.toLowerCase();
    const name =
      [p.nickname, p.adv_name]
        .find((s): s is string => typeof s === 'string' && !!s.trim())
        ?.trim() ?? key.slice(0, 12);
    const lat = p.adv_lat,
      lon = p.adv_lon;
    const located =
      typeof lat === 'number' &&
      typeof lon === 'number' &&
      Math.abs(lat) <= 90 &&
      Math.abs(lon) <= 180 &&
      (lat !== 0 || lon !== 0);
    const advert =
      typeof p.last_advert === 'number' && Number.isSafeInteger(p.last_advert) && p.last_advert > 0
        ? p.last_advert > 99_999_999_999
          ? Math.floor(p.last_advert / 1000)
          : p.last_advert
        : 0;
    for (const radio of receivers) {
      put.run(
        radio,
        key,
        name,
        typeof p.contact_type === 'number' && Number.isInteger(p.contact_type) ? p.contact_type : 0,
        typeof p.contact_flags === 'number' && Number.isInteger(p.contact_flags)
          ? p.contact_flags
          : 0,
        located ? lat : null,
        located ? lon : null,
        advert,
        advert * 1000,
      );
      if (p.favorited === 1 || p.favorited === true) pin.run(radio, key, radio, key);
    }
  }
  for (const radio of receivers)
    sql('DELETE FROM metadata WHERE key=?').run('contact-summary:' + radio);
  return receivers;
}
