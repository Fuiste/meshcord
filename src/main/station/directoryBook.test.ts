import { expect, it } from 'vitest';

import { openStationStore } from './store';

const radio = '01'.repeat(32),
  other = '02'.repeat(32),
  key = 'a3'.repeat(32);

it.each([
  { callsign: 'ce\u009bdar', role: 'logistics' },
  { callsign: 'cedar', role: 'log\u0085istics' },
])('rejects c1 controls in team callsigns and roles without saving the member', (fields) => {
  const store = openStationStore(':memory:');
  try {
    expect(() =>
      store.directoryCommand({
        kind: 'team.save',
        command_id: 'save',
        unit_id: 7,
        is_self: false,
        expected_revision: 0,
        ...fields,
      }),
    ).toThrow(expect.objectContaining({ code: 'invalid_input' }));
    expect(store.teamMembers(false).members).toEqual([]);
  } finally {
    store.close();
  }
});

it('keeps friends radio-scoped and uses revisions to preserve independently edited contact cards', () => {
  const store = openStationStore(':memory:');
  const save = {
    kind: 'team.save',
    command_id: 'save',
    unit_id: 7,
    callsign: 'cedar',
    role: 'logistics',
    is_self: false,
    expected_revision: 0,
  } as const;
  try {
    store.reconcileContacts(radio, [
      { public_key: key, name: 'trailhead', type: 1, flags: 0, last_advert_seconds: 0 },
    ]);
    store.directoryCommand({
      kind: 'friend.set',
      command_id: 'favorite',
      radio_id: radio,
      peer_key: key,
      pinned: true,
    });
    expect(store.friends(radio).friends[0]).toMatchObject({ peer_key: key, active: true });
    expect(store.friends(other).friends).toEqual([]);
    expect(store.directoryCommand(save)).toEqual(store.directoryCommand(save));
    expect(store.teamMembers(true).members).toEqual([]);
    const link = {
      kind: 'team.link',
      command_id: 'join',
      unit_id: 7,
      peer_key: key,
      radio_id: radio,
      expected_revision: 1,
      on_roster: true,
    } as const;
    store.directoryCommand(link);
    expect(store.teamMembers(true).members[0]).toMatchObject({
      callsign: 'cedar',
      revision: 2,
      links: [{ name: 'trailhead' }],
    });
    expect(() =>
      store.directoryCommand({ ...save, command_id: 'stale', expected_revision: 1 }),
    ).toThrow('member changed');
    expect(() => store.directoryCommand({ ...link, unit_id: 8 })).toThrow('different request');
    store.directoryCommand({ ...save, command_id: 'other', unit_id: 8 });
    expect(() => store.directoryCommand({ ...link, command_id: 'take', unit_id: 8 })).toThrow(
      'another member',
    );
    store.directoryCommand({
      ...link,
      command_id: 'off-roster',
      on_roster: false,
      expected_revision: 2,
    });
    expect(store.teamMembers(true).members).toEqual([]);
    expect(store.teamMembers(false).members[0].links[0].on_roster).toBe(false);
    store.directoryCommand({
      kind: 'team.remove',
      command_id: 'delete',
      unit_id: 7,
      expected_revision: 3,
    });
    expect(store.friends(radio).friends).toHaveLength(1);
    expect(store.teamMembers(false).members.map((c) => c.unit_id)).toEqual([8]);
  } finally {
    store.close();
  }
});
