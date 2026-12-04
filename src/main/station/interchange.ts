import { open, unlink } from 'node:fs/promises';

import { Schema } from 'effect';

import { IncidentTimeline } from '../../shared/stationIncidents';
import { ExportSelection } from '../../shared/stationInterchange';
import { escapeXml } from '../../shared/xmlEscape';
import { stationQuery } from './clientApi';

const Point = Schema.Struct({
  name: Schema.String,
  latitude: Schema.NullOr(Schema.Number),
  longitude: Schema.NullOr(Schema.Number),
  last_advert_seconds: Schema.Int,
});
function textNode(text: string) {
  const valid = Array.from(text)
    .filter((c) => {
      const n = c.codePointAt(0)!;
      return (
        n === 9 ||
        n === 10 ||
        n === 13 ||
        (n >= 32 && n <= 0xd7ff) ||
        (n >= 0xe000 && n <= 0xfffd) ||
        (n >= 0x10000 && n <= 0x10ffff)
      );
    })
    .join('');
  return escapeXml(valid);
}
export async function selectionFile(profileDir: string, selection: ExportSelection) {
  const target = Schema.decodeUnknownSync(ExportSelection)(selection, {
    onExcessProperty: 'error',
  });
  if (target.kind === 'waypoint') {
    const p = Schema.decodeUnknownSync(Point)(
      await stationQuery(profileDir, '/v1/contacts/' + target.id + '?radio=' + target.radio),
    );
    if (
      p.latitude === null ||
      p.longitude === null ||
      Math.abs(p.latitude) > 90 ||
      Math.abs(p.longitude) > 180
    )
      throw new Error('this contact has no reported position');
    const time =
      p.last_advert_seconds > 0 ? new Date(p.last_advert_seconds * 1000).toISOString() : null;
    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="meshcord" xmlns="http://www.topografix.com/GPX/1/1">',
      '<wpt lat="' +
        p.latitude.toFixed(7) +
        '" lon="' +
        (p.longitude === 180 ? -180 : p.longitude).toFixed(7) +
        '"><name>' +
        textNode(p.name || 'selected station') +
        '</name>' +
        (time ? '<desc>last advert ' + time + '</desc>' : '') +
        '</wpt>',
      '</gpx>',
      '',
    ].join('\n');
  }
  const { incident: i } = Schema.decodeUnknownSync(IncidentTimeline)(
    await stationQuery(profileDir, '/v1/incidents/' + target.radio + '/' + target.id),
  );
  const position =
    i.latitude !== null && i.longitude !== null
      ? { latitude: i.latitude, longitude: i.longitude }
      : null;
  return (
    JSON.stringify(
      {
        format: 'meshcord.incident',
        version: 1,
        reference: i.reference,
        reporter: i.sender,
        severity: ['mayday', 'urgent', 'safety', 'routine'][i.severity],
        codes: i.codes,
        description: i.detail,
        drill: i.drill,
        status: i.status,
        reported_position: position,
        first_seen: new Date(i.first_seen).toISOString(),
        last_seen: new Date(i.last_seen).toISOString(),
      },
      null,
      2,
    ) + '\n'
  );
}
export async function writeSelection(destination: string, contents: string) {
  const file = await open(destination, 'wx', 0o600).catch((cause: unknown) => {
    if (cause instanceof Error && 'code' in cause && cause.code === 'EEXIST')
      throw new Error('file already exists; choose a new name');
    throw cause;
  });
  let complete = false;
  try {
    await file.writeFile(contents, 'utf8');
    await file.sync();
    complete = true;
    return { bytes: Buffer.byteLength(contents) };
  } finally {
    try {
      await file.close();
    } finally {
      if (!complete) await unlink(destination);
    }
  }
}
