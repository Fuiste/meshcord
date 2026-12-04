import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { openStationStore } from './store';

const radio_id = '37'.repeat(32);

it('applies local commands in the journal transaction and retains their original result', () => {
  const db = openStationStore(':memory:');
  try {
    const channel = db.saveChannel({
      radio_id,
      channel_index: 0,
      fingerprint: 'key',
      name: 'public',
    });
    const conversation_id = channel.conversation_id;
    const recv = (frame_id: string) =>
      db.receive({ conversation_id, frame_id, sender: 'peer', text: 'hello', timestamp: 10 });
    const first = recv('first');
    const request = {
      kind: 'chat.read' as const,
      radio_id,
      conversation_id,
      message_id: first.message_id,
      command_id: 'read',
    };
    expect(db.applyLocalControl(request).entry).toMatchObject({
      state: 'complete',
      result: { unread_count: 0 },
    });
    recv('second');
    const cursor = db.snapshot().cursor;
    expect(db.applyLocalControl(request)).toMatchObject({
      created: false,
      entry: { result: { unread_count: 0 } },
    });
    expect(db.snapshot().conversations[0].unread_count).toBe(1);
    expect(db.events(cursor).events).toHaveLength(0);
    const error = { ...request, command_id: 'rejected', message_id: 'unknown' };
    const failure = db.applyLocalControl(error);
    expect(failure.entry).toMatchObject({ state: 'failed', code: 'not_found' });
    expect(db.applyLocalControl(error)).toEqual({ ...failure, created: false });
    const device = {
      kind: 'radio.add_tcp' as const,
      command_id: 'add',
      host: 'localhost',
      port: 5000,
    };
    const registered = db.applyLocalControl(device, 'device');
    expect(registered.entry.result).toMatchObject({ device_id: 'device' });
    expect(db.applyLocalControl(device, 'ignored')).toEqual({ ...registered, created: false });
    expect(db.events(cursor).events).toMatchObject([
      { kind: 'station.updated', radio_id: null, entity_id: 'device' },
    ]);
    expect(() => db.applyLocalControl({ ...device, port: 6000 }, 'device')).toThrow(
      /different request/,
    );
    const send = {
      kind: 'chat.send' as const,
      command_id: 'add',
      radio_id,
      conversation_id,
      text: 'hello',
    };
    expect(() => db.findAccepted(send)).toThrow(/different request/);
    db.accept({ ...send, command_id: 'other' });
    expect(() => db.applyLocalControl({ ...device, command_id: 'other' }, 'else')).toThrow(
      /different request/,
    );
  } finally {
    db.close();
  }
});

it('remembers remote command outcomes, including a restart during a pending transition', () => {
  const dir = mkdtempSync(join(tmpdir(), 'meshcord-command-journal-'));
  const filename = join(dir, 'station.db');
  const pending = { kind: 'radio.connect' as const, command_id: 'first', device_id: 'device' };
  const complete = { kind: 'radio.disconnect' as const, command_id: 'second', radio_id };
  const failed = { ...pending, command_id: 'third' };
  try {
    const db = openStationStore(filename);
    try {
      expect(db.beginControl(pending)).toEqual({ created: true, entry: { state: 'pending' } });
      expect(db.beginControl(pending)).toEqual({ created: false, entry: { state: 'pending' } });
      db.beginControl(complete);
      const result = { radio_id, connected: false };
      db.completeControl(complete.command_id, result);
      expect(db.beginControl(complete)).toEqual({
        created: false,
        entry: { state: 'complete', result },
      });
      expect(() => db.completeControl(complete.command_id, {})).toThrow(/not pending/);
      db.beginControl(failed);
      db.failControl(failed.command_id, 'unavailable', 'offline');
    } finally {
      db.close();
    }
    const resumed = openStationStore(filename);
    try {
      expect(resumed.beginControl(pending)).toMatchObject({
        created: false,
        entry: { state: 'failed', code: 'outcome_unknown' },
      });
      expect(() => resumed.completeControl(pending.command_id, { connected: true })).toThrow(
        /not pending/,
      );
      expect(resumed.beginControl(complete)).toMatchObject({ entry: { state: 'complete' } });
      expect(resumed.beginControl(failed)).toMatchObject({
        entry: { state: 'failed', code: 'unavailable', message: 'offline' },
      });
    } finally {
      resumed.close();
    }
  } finally {
    rmSync(dir, { force: true, recursive: true, maxRetries: 5, retryDelay: 25 });
  }
});
