import { createHash } from 'node:crypto';
import type { StatementSync } from 'node:sqlite';

import {
  decode,
  encode,
  getByteLength,
  isMECP,
  MAX_MESSAGE_BYTES,
  type Severity,
} from '../../shared/mecp/engine';
import type { StationSendCommand } from '../../shared/stationContract';
import type { IncidentCommand, IncidentRow } from '../../shared/stationIncidents';
import { finishCommand, reserveCommand } from './storeControl';
import { StationStoreError } from './storeTypes';

export const incidentSchema = `
CREATE TABLE incident (
  seq INTEGER PRIMARY KEY,incident_id TEXT NOT NULL UNIQUE,radio_id TEXT NOT NULL,conversation_id TEXT NOT NULL REFERENCES conversation(conversation_id),
  sender TEXT NOT NULL,own INTEGER NOT NULL,severity INTEGER NOT NULL,codes TEXT NOT NULL,detail TEXT NOT NULL,reference TEXT,
  drill INTEGER NOT NULL,beacon INTEGER NOT NULL,status TEXT NOT NULL,latitude REAL,longitude REAL,
  first_seen INTEGER NOT NULL,last_seen INTEGER NOT NULL,revision INTEGER NOT NULL,reports INTEGER NOT NULL,heard_acks INTEGER NOT NULL
) STRICT;
CREATE INDEX incident_page ON incident(radio_id,status,seq DESC);
CREATE INDEX incident_ref ON incident(conversation_id,reference,drill,status);
CREATE INDEX incident_sender ON incident(conversation_id,sender,detail,drill,status);
CREATE TABLE incident_event(seq INTEGER PRIMARY KEY,incident_id TEXT NOT NULL REFERENCES incident(incident_id),
  at INTEGER NOT NULL,kind TEXT NOT NULL,detail TEXT NOT NULL,message_id TEXT UNIQUE) STRICT;
CREATE INDEX incident_event_page ON incident_event(incident_id,seq DESC);
PRAGMA user_version=16;`;
type Sql = (query: string) => StatementSync;
interface Dependencies {
  sql: Sql;
  transaction: <A>(run: () => A) => A;
  now: () => number;
  change: (radio: string, conversation: string, id: string) => void;
}
const toRow = (r: Record<string, unknown>): IncidentRow => ({
  seq: Number(r.seq),
  incident_id: String(r.incident_id),
  radio_id: String(r.radio_id),
  conversation_id: String(r.conversation_id),
  sender: String(r.sender),
  own: r.own === 1,
  severity: Number(r.severity),
  codes: JSON.parse(String(r.codes)) as string[],
  detail: String(r.detail),
  reference: typeof r.reference === 'string' ? r.reference : null,
  drill: r.drill === 1,
  beacon: r.beacon === 1,
  status: r.status === 'resolved' ? 'resolved' : 'open',
  latitude: typeof r.latitude === 'number' ? r.latitude : null,
  longitude: typeof r.longitude === 'number' ? r.longitude : null,
  first_seen: Number(r.first_seen),
  last_seen: Number(r.last_seen),
  revision: Number(r.revision),
  reports: Number(r.reports),
  heard_acks: Number(r.heard_acks),
});
const pageLimit = 100;
export function incidentBook({ sql, transaction, now, change }: Dependencies) {
  function get(radio: string, id: string) {
    const row = sql('SELECT * FROM incident WHERE radio_id=? AND incident_id=?').get(radio, id);
    if (!row) throw new StationStoreError('not_found', 'unknown incident on this radio');
    return toRow(row);
  }
  function event(id: string, at: number, kind: string, detail: string, messageId: string | null) {
    sql('INSERT INTO incident_event(incident_id,at,kind,detail,message_id) VALUES(?,?,?,?,?)').run(
      id,
      at,
      kind,
      detail,
      messageId,
    );
  }
  function recordIncident(
    radio: string,
    conversation: string,
    sender: string,
    message: string,
    at: number,
    messageId: string,
    own: boolean,
    archived = false,
    selectedIncident?: string,
  ) {
    if (!isMECP(message) || getByteLength(message) > MAX_MESSAGE_BYTES) return;
    const p = decode(message);
    if (!p.valid || p.severity === null || !p.codes.length) return;
    if (sql('SELECT 1 FROM incident_event WHERE message_id=?').get(messageId)) return;
    const ref = p.extracted.reference ?? null,
      drill = Number(p.isDrill),
      codes = JSON.stringify(p.codes);
    const ack = p.codes.includes('R01') || p.codes.includes('B02'),
      cancel = p.codes.includes('B03');
    if (ack || cancel) {
      // Ambiguous channel observations stay visible in chat without attaching to a person.
      // A display name alone cannot authenticate someone else's "I am OK".
      if (!ref && !selectedIncident) return;
      const candidates =
        own && selectedIncident
          ? sql(
              'SELECT incident_id,sender,own,beacon FROM incident WHERE incident_id=? AND radio_id=? AND conversation_id=? AND drill=?',
            ).all(selectedIncident, radio, conversation, drill)
          : sql(
              "SELECT incident_id,sender,own,beacon FROM incident WHERE conversation_id=? AND reference=? AND drill=? AND status='open' LIMIT 2",
            ).all(conversation, ref, drill);
      if (candidates.length !== 1) return;
      const candidate = candidates[0],
        id = String(candidate.incident_id);
      if (cancel && (!candidate.beacon || candidate.sender !== sender)) return;
      if (ack && candidate.sender === sender) return;
      const kind = cancel
        ? own
          ? 'cancel_queued'
          : 'cancel_reported'
        : own
          ? 'ack_queued'
          : 'ack_heard';
      event(id, at, archived ? 'archived_' + kind : kind, message, messageId);
      sql(
        'UPDATE incident SET revision=revision+1,heard_acks=heard_acks+?,last_seen=max(last_seen,?) WHERE incident_id=?',
      ).run(Number(ack && !own), at, id);
      change(radio, conversation, id);
      return;
    }
    const beacon = Number(p.codes.includes('B01'));
    const found = ref
      ? sql(
          "SELECT incident_id FROM incident WHERE conversation_id=? AND sender=? AND own=? AND reference=? AND drill=? AND status='open' LIMIT 1",
        ).get(conversation, sender, Number(own), ref, drill)
      : sql(
          "SELECT incident_id FROM incident WHERE conversation_id=? AND sender=? AND own=? AND reference IS NULL AND drill=? AND detail=? AND codes=? AND status='open' AND last_seen BETWEEN ? AND ? LIMIT 1",
        ).get(
          conversation,
          sender,
          Number(own),
          drill,
          p.freetext ?? '',
          codes,
          at - 600_000,
          at + 600_000,
        );
    const id = String(found?.incident_id ?? messageId),
      lat = p.extracted.gps?.lat ?? null,
      lon = p.extracted.gps?.lon ?? null;
    if (found) {
      sql(`UPDATE incident SET severity=min(severity,?),codes=?,detail=?,beacon=max(beacon,?),latitude=coalesce(?,latitude),
        longitude=coalesce(?,longitude),last_seen=max(last_seen,?),first_seen=min(first_seen,?),revision=revision+1,reports=reports+1 WHERE incident_id=?`).run(
        p.severity,
        codes,
        p.freetext ?? '',
        beacon,
        lat,
        lon,
        at,
        at,
        id,
      );
    } else {
      sql(`INSERT INTO incident(incident_id,radio_id,conversation_id,sender,own,severity,codes,detail,reference,drill,beacon,status,
        latitude,longitude,first_seen,last_seen,revision,reports,heard_acks) VALUES(?,?,?,?,?,?,?,?,?,?,?,'open',?,?,?,?,1,1,0)`).run(
        id,
        radio,
        conversation,
        sender,
        Number(own),
        p.severity,
        codes,
        p.freetext ?? '',
        ref,
        drill,
        beacon,
        lat,
        lon,
        at,
        at,
      );
    }
    event(
      id,
      at,
      archived ? 'report_archived' : own ? 'report_queued' : 'report_received',
      message,
      messageId,
    );
    change(radio, conversation, id);
  }
  function incidents(radio: string, closed: boolean, before = Number.MAX_SAFE_INTEGER) {
    const rows = sql(
      'SELECT * FROM incident WHERE radio_id=? AND status=? AND seq<? ORDER BY seq DESC LIMIT 101',
    ).all(radio, closed ? 'resolved' : 'open', before);
    const incidents = rows.slice(0, pageLimit).map(toRow);
    return { incidents, next: rows.length > pageLimit ? incidents[pageLimit - 1].seq : null };
  }
  function incidentTimeline(radio: string, id: string, before = Number.MAX_SAFE_INTEGER) {
    const incident = get(radio, id);
    const rows = sql(
      'SELECT seq,at,kind,detail,message_id FROM incident_event WHERE incident_id=? AND seq<? ORDER BY seq DESC LIMIT 101',
    ).all(id, before);
    const events = rows.slice(0, pageLimit).map((r) => ({
      seq: Number(r.seq),
      at: Number(r.at),
      kind: String(r.kind),
      detail: String(r.detail),
      message_id: typeof r.message_id === 'string' ? r.message_id : null,
    }));
    return { incident, events, next: rows.length > pageLimit ? events[pageLimit - 1].seq : null };
  }
  function incidentAction(cmd: IncidentCommand) {
    return transaction(() => {
      const payload = JSON.stringify([
        cmd.kind,
        cmd.radio_id,
        cmd.incident_id,
        cmd.kind === 'incident.respond'
          ? cmd.response
          : cmd.kind === 'incident.note'
            ? cmd.text
            : [cmd.status, cmd.expected_revision],
      ]);
      const reservation = reserveCommand(sql, cmd.command_id, payload);
      if (!reservation.created)
        return reservation.entry.result as StationSendCommand | { updated: true };
      const row = get(cmd.radio_id, cmd.incident_id);
      let result: StationSendCommand | { updated: true };
      if (cmd.kind === 'incident.respond') {
        if (row.status !== 'open')
          throw new StationStoreError('conflict', 'incident has been resolved');
        if (cmd.response === 'cancel' && (!row.own || !row.beacon))
          throw new StationStoreError('conflict', 'only the originator can cancel a beacon');
        if (cmd.response === 'ack' && row.own)
          throw new StationStoreError('conflict', 'cannot acknowledge your own report');
        const codes =
          cmd.response === 'cancel'
            ? ['B03']
            : row.beacon
              ? ['B02']
              : ['R01', ...row.codes.filter((c) => c !== 'R01')];
        if (row.drill && !codes.includes('D01') && !codes.includes('D02')) codes.push('D01');
        const reference = row.reference ? '#' + row.reference : '';
        const text = encode(row.severity as Severity, codes, reference);
        if (text.overLimit)
          throw new StationStoreError(
            'invalid_input',
            'acknowledgement exceeds protocol byte limit',
          );
        result = {
          kind: 'chat.send',
          command_id: 'incident-' + createHash('sha256').update(cmd.command_id).digest('hex'),
          radio_id: row.radio_id,
          conversation_id: row.conversation_id,
          text: text.message,
        };
      } else {
        if (cmd.kind === 'incident.state' && cmd.expected_revision !== row.revision)
          throw new StationStoreError(
            'conflict',
            'incident changed; refresh before changing its status',
          );
        if (cmd.kind === 'incident.note' && !cmd.text.trim())
          throw new StationStoreError('invalid_input', 'empty incident note');
        event(
          row.incident_id,
          now(),
          cmd.kind === 'incident.state' ? cmd.status : 'note',
          cmd.kind === 'incident.note' ? cmd.text.trim() : '',
          null,
        );
        sql('UPDATE incident SET status=?,revision=revision+1 WHERE incident_id=?').run(
          cmd.kind === 'incident.state' ? cmd.status : row.status,
          row.incident_id,
        );
        change(row.radio_id, row.conversation_id, row.incident_id);
        result = { updated: true };
      }
      finishCommand(sql, cmd.command_id, { state: 'complete', result });
      return result;
    });
  }
  return { recordIncident, incidents, incidentTimeline, incidentAction };
}
export type RecordIncident = ReturnType<typeof incidentBook>['recordIncident'];
