import { expect, it } from 'vitest';

import { decodeStationCommand } from '../../shared/stationContract';
import type { BroadcastDefinition } from '../../shared/stationSchedules';
import { openStationStore } from './store';

const radio = '12'.repeat(32),
  key = '34'.repeat(32);
const time = new Date(2026, 10, 30, 8, 55).getTime();
const definition: BroadcastDefinition = {
  enabled: true,
  label: 'check-in',
  text: 'fixture',
  targets: [{ enabled: true, kind: 'channel', key, radio_id: radio }],
  rule: { interval: 'daily', timeOfDayMin: 9 * 60 },
};
const save = { kind: 'schedule.save', command_id: 'save', slot: 1, expect: 0, definition } as const;
const master = { kind: 'schedule.master', command_id: 'arm', expect: 0, enabled: true } as const;
function fixture() {
  const db = openStationStore(':memory:');
  db.saveChannel({ radio_id: radio, name: 'fixture', channel_index: 1, fingerprint: key });
  return db;
}
it('advances the timer atomically, suppresses replay and leaves manual sends independent of the clock', () => {
  const db = fixture();
  try {
    expect(db.scheduleList()).toMatchObject({
      enabled: false,
      revision: 0,
      slots: Array.from({ length: 12 }, (_, i) => ({ slot: i + 1, definition: null })),
    });
    db.scheduleMutate(save, time, {});
    const manual = { kind: 'schedule.run_now', slot: 1, expect: 1, command_id: 'manual' } as const;
    const run = db.scheduleMutate(manual, time, {}).run!;
    expect(run.source).toBe('manual');
    expect(db.scheduleMutate(manual, time, {}).run).toBeNull();
    db.scheduleRecord(run.id, 0, 'skipped', 'offline', null);
    db.scheduleFinish(run.id, time);
    expect(db.scheduleHistory(1).runs[0]).toMatchObject({
      state: 'skipped',
      targets: [{ detail: 'offline' }],
    });
    db.scheduleMutate(master, time, {});
    const due = db.scheduleList().slots[0].next_due!;
    const fired = db.scheduleTick(due, false).run!;
    expect(fired.source).toBe('timer');
    expect(db.scheduleTick(due, false).run).toBeNull();
    db.scheduleStartup(due + 10);
    expect(db.scheduleHistory(1).runs[0]).toMatchObject({ state: 'interrupted' });
    const tomorrow = db.scheduleList().slots[0].next_due!;
    expect(db.scheduleTick(tomorrow + 60000, true).run).toBeNull();
    expect(db.scheduleHistory(1).runs[0]).toMatchObject({ state: 'missed' });
    expect(db.scheduleTick(tomorrow, false).run).toBeNull();
  } finally {
    db.close();
  }
});
it('binds full identities, rejects ambiguous slots and stale edits, and enforces one packet in utf-8', () => {
  const db = fixture();
  try {
    expect(db.scheduleTargets(radio).targets).toMatchObject([{ kind: 'channel', key }]);
    expect(() =>
      db.scheduleMutate(
        { ...save, definition: { ...definition, text: '🚩'.repeat(40) } },
        time,
        {},
      ),
    ).toThrow(/one-packet/);
    expect(() =>
      db.scheduleMutate(
        {
          ...save,
          definition: {
            ...definition,
            rule: { interval: 'biweekly', timeOfDayMin: 0, weekday: 1, anchorYmd: '2026-02-31' },
          },
        },
        time,
        {},
      ),
    ).toThrow(/reference date/);
    expect(
      decodeStationCommand({
        ...save,
        definition: { ...definition, targets: Array(9).fill(definition.targets[0]) },
      }),
    ).toBeUndefined();
    db.scheduleMutate(save, time, {});
    expect(() => db.scheduleMutate({ ...save, command_id: 'edit' }, time, {})).toThrow(/changed/);
    db.saveChannel({ radio_id: radio, name: 'duplicate', channel_index: 2, fingerprint: key });
    expect(db.scheduleTargets(radio).targets).toHaveLength(0);
    expect(() => db.scheduleResolve(definition.targets[0])).toThrow(/ambiguous/);
  } finally {
    db.close();
  }
});
