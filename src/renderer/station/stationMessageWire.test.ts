import { describe, expect, it } from 'vitest';

import { parseMeshcoreOpenReactionWire } from '../../shared/meshcoreOpenReactionWire';
import {
  type ChatRow,
  reactionHash,
  reactionParents,
  reactionText,
  replyPrefix,
  signalText,
} from './stationMessageWire';

const row: ChatRow = {
  message_id: 'm',
  conversation_id: 'c',
  sender: 'alder',
  text: 'on the trail',
  timestamp: 1800000000123,
  observed_at: 1800600000000,
  direction: 'inbound',
  latest_attempt: null,
};
describe('station message actions', () => {
  it('uses the sender and radio timestamp for replies and interoperable emoji reactions', () => {
    expect(replyPrefix(row, 'alder')).toBe('@[alder#1800000000]');
    const parsed = parseMeshcoreOpenReactionWire(reactionText(row, 'alder', false, '👍'));
    expect(parsed).toEqual({ targetHash: reactionHash(row, 'alder', false), emoji: '👍' });
    expect(reactionHash(row, 'alder', true)).toBe(reactionHash(row, 'renamed contact', true));
    const shared = reactionParents([row, { ...row, message_id: 'other' }], () => 'alder', false);
    expect(shared.get(parsed!.targetHash)).toBeNull();
  });
  it('reports only saved reception evidence and respects the entire encoded byte budget', () => {
    expect(signalText(row, 'alder', 150)).toBeNull();
    expect(signalText({ ...row, reception: { hops: 0, snr_db: -4.5 } }, 'alder', 150)).toBe(
      '@[alder#1800000000] ack: SNR -4.5 dB, 0 hops',
    );
    expect(signalText({ ...row, reception: {} }, 'alder', 150)).toContain('received via RF');
    expect(signalText({ ...row, reception: {} }, 'alder', 10)).toBeNull();
    expect(
      signalText({ ...row, direction: 'outbound', reception: { hops: 1 } }, 'alder', 150),
    ).toBeNull();
  });
});
