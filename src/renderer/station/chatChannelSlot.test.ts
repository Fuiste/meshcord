import { expect, it } from 'vitest';

import { type ChatChannelTarget, writableChannelSlot } from './chatChannelSlot';

const target = { radio: 'local', radioName: 'station' };
const channel = {
  slot: 2,
  name: 'summit',
  revision: 'observed-revision',
  fingerprint: 'summit-key-hash',
};
const settings = { radio_id: target.radio, channels: [channel], channel_capacity: 4 };
const remove: NonNullable<ChatChannelTarget['remove']> = {
  active: true,
  radio_id: target.radio,
  kind: 'channel',
  channel_index: channel.slot,
  name: channel.name,
  fingerprint: channel.fingerprint,
};

it('adds only to an empty writable slot on the selected receiver', () => {
  expect(writableChannelSlot(settings, target)).toEqual({ slot: 1, revision: 'empty' });
  expect(writableChannelSlot({ ...settings, channel_capacity: 1 }, target)).toBeUndefined();
  expect(
    writableChannelSlot(
      { ...settings, channels: [channel, { ...channel, slot: 1 }], channel_capacity: 3 },
      target,
    ),
  ).toBeUndefined();
  expect(writableChannelSlot(settings, { ...target, radio: 'another' })).toBeUndefined();
});

it('binds removal to the active conversation, channel key and verified radio slot revision', () => {
  expect(writableChannelSlot(settings, { ...target, remove })).toEqual(channel);
  for (const change of [
    { active: false },
    { radio_id: 'another' },
    { channel_index: 0 },
    { channel_index: 3 },
    { fingerprint: 'rotated' },
    { fingerprint: null },
    { name: 'previous name' },
    { kind: 'direct' as const },
  ])
    expect(
      writableChannelSlot(settings, { ...target, remove: { ...remove, ...change } }),
    ).toBeUndefined();
  expect(
    writableChannelSlot(
      { ...settings, channels: [{ ...channel, slot: 0 }] },
      { ...target, remove: { ...remove, channel_index: 0 } },
    ),
  ).toBeUndefined();
});
