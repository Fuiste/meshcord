import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { openStationStore } from './store';

const radio = 'a1'.repeat(32),
  other = 'b2'.repeat(32);
it('replays reports, marks drills, keeps observer evidence scoped, and recovers local actions after restart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meshcord-incidents-')),
    file = join(dir, 'fixture.sqlite');
  let db = openStationStore(file);
  try {
    const ch = db.saveChannel({
      radio_id: radio,
      channel_index: 0,
      name: 'field',
      fingerprint: 'c3'.repeat(32),
    });
    const receive = (frame_id: string, sender: string, text: string) =>
      db.receive({ conversation_id: ch.conversation_id, frame_id, sender, text, timestamp: 1234 });
    const msg = receive('m1', 'shelter', 'MECP/1/B01 M01 #valley 48.1,-122.2');
    receive('m1', 'shelter', 'MECP/1/B01 M01 #valley 48.1,-122.2');
    expect(db.incidents(radio, false).incidents).toHaveLength(1);
    expect(db.incidentTimeline(radio, msg.message_id).incident).toMatchObject({
      beacon: true,
      reference: 'valley',
      latitude: 48.1,
      longitude: -122.2,
      reports: 1,
    });
    expect(db.incidents(other, false).incidents).toEqual([]);
    receive('m2', 'shelter', 'MECP/0/B01 M01 #valley');
    const row = () => db.incidentTimeline(radio, msg.message_id).incident;
    expect(row()).toMatchObject({ severity: 0, reports: 2 });
    const response = {
      kind: 'incident.respond',
      command_id: 'reply',
      radio_id: radio,
      incident_id: msg.message_id,
      response: 'ack',
    } as const;
    const tx = db.incidentAction(response);
    expect(tx).toMatchObject({
      kind: 'chat.send',
      text: 'MECP/0/B02 #valley',
      conversation_id: ch.conversation_id,
    });
    if (!('kind' in tx)) throw Error('expected outgoing message');
    db.accept(tx);
    expect(row().heard_acks).toBe(0);
    receive('m3', 'north', 'MECP/0/B02 #valley');
    expect(row().heard_acks).toBe(1);
    expect(() =>
      db.incidentAction({ ...response, command_id: 'forbidden', response: 'cancel' }),
    ).toThrow('originator');
    receive('m4', 'north', 'MECP/0/B03 #valley');
    expect(row().status).toBe('open');
    receive('m5', 'elsewhere', 'MECP/1/M05 #valley');
    receive('m6', 'third', 'MECP/0/R01 M01 #valley');
    expect(row().heard_acks).toBe(1);
    const drill = receive('m7', 'shelter', 'MECP/0/B01 D01 #valley');
    expect(db.incidentTimeline(radio, drill.message_id).incident.drill).toBe(true);
    const resolved = {
      kind: 'incident.state',
      command_id: 'close',
      radio_id: radio,
      incident_id: msg.message_id,
      expected_revision: row().revision,
      status: 'resolved',
    } as const;
    db.incidentAction(resolved);
    db.incidentAction(resolved);
    expect(() => db.incidentAction({ ...resolved, command_id: 'stale' })).toThrow(
      'incident changed',
    );
    expect(() => db.incidentTimeline(other, msg.message_id)).toThrow('unknown incident');
    db.close();
    db = openStationStore(file);
    expect(db.incidentAction(response)).toEqual(tx);
    expect(db.incidents(radio, true).incidents[0].incident_id).toBe(msg.message_id);
    expect(db.incidentTimeline(radio, msg.message_id).events.map((e) => e.kind)).toEqual([
      'resolved',
      'ack_heard',
      'ack_queued',
      'report_received',
      'report_received',
    ]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
