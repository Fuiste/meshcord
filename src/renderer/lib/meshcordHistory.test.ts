import { describe, expect, it } from 'vitest';

import type { MessageRecord } from '../stores/messageStore';
import { meshcordHistoryForRadio, meshcordHistoryOwner } from './meshcordHistory';
import { remapChannelMessagesToLiveSlots } from './remapChannelMessagesToLiveSlots';
import { messageRecordsToChatMessages } from './storeRecordAdapters';

const dm: MessageRecord = {
  id: 'dm',
  from: 66,
  to: 171,
  channelIndex: -1,
  timestamp: 17,
  payload: 'private',
  radioNodeId: 171,
};
const channel: MessageRecord = {
  ...dm,
  id: 'channel',
  channelIndex: 1,
  to: 0,
  channelKey: 'shared-channel',
  payload: 'forecast',
};
const room: MessageRecord = { ...dm, id: 'room', channelIndex: -2, roomServerId: 9 };
const b = { radioNodeId: 172, keyByIndex: { 0: 'shared-channel' } };
describe('owner-bound MeshCore history', () => {
  it('uses the full MeshCore key to compute the persisted numeric owner, including all eight words', () => {
    const key = 'ab000000' + '01'.padEnd(8, '0') + '00'.repeat(24);
    expect(meshcordHistoryOwner('meshcore:pk:' + key)).toBe(170);
  });
  it('removes foreign DMs and rooms before they enter a live inbox or operational feed', () => {
    const rows = [dm, room, channel];
    expect(meshcordHistoryForRadio(rows, 172)).toEqual([]);
    expect(meshcordHistoryForRadio(rows, 172, b)).toEqual([{ ...channel, isHistory: true }]);
    expect(meshcordHistoryForRadio(rows, 171)).toEqual(rows);
    expect(meshcordHistoryForRadio(rows, undefined)).toBe(rows);
    const legacy = { ...dm, radioNodeId: undefined };
    expect(meshcordHistoryForRadio([legacy], 172)).toEqual([legacy]);
    expect(meshcordHistoryForRadio(rows, 0, b)).toEqual([]);
  });
  it('prefers the actual local receipt when the same shared flood appears in both archives', () => {
    const local = { ...channel, id: 'own', radioNodeId: 172, channelIndex: 0 };
    const rows = meshcordHistoryForRadio([channel, local], 172, b);
    const result = remapChannelMessagesToLiveSlots(messageRecordsToChatMessages(rows), b);
    expect(result).toHaveLength(1);
    expect(result[0].radioNodeId).toBe(172);
    expect(result[0].isHistory).toBeFalsy();
  });
});
