import { describe, expect, it } from 'vitest';

import { decodeStationCommand } from './stationContract';

const message = {
  kind: 'chat.send',
  command_id: 'first-attempt',
  radio_id: 'ab'.repeat(32),
  conversation_id: 'ch-0',
  text: 'at the footbridge',
};

describe('station v1 command wire format', () => {
  it('accepts an explicit target and preserves the original message', () => {
    expect(decodeStationCommand(message)).toEqual(message);
  });

  it.each([
    { ...message, radio_id: 'short-key' },
    { ...message, radio_id: undefined },
    { ...message, text: '' },
    { ...message, conversation_id: '../other-profile' },
    { ...message, unexpected: 'typo' },
    { kind: 'chat.retry', command_id: 'a', radio_id: message.radio_id, message_id: 'm' },
    {
      kind: 'chat.retry',
      command_id: 'a',
      radio_id: message.radio_id,
      message_id: 'm',
      expected_attempt: 0,
    },
    { kind: 'radio.add_tcp', command_id: 'a', host: 'localhost', port: 65536 },
  ])('rejects a malformed mutation before dispatch', (input) => {
    expect(decodeStationCommand(input)).toBeUndefined();
  });

  it('allows a deliberate retry only with the prior attempt number', () => {
    const retry = {
      kind: 'chat.retry',
      command_id: 'new-attempt',
      radio_id: message.radio_id,
      message_id: 'msg-18',
      expected_attempt: 1,
    };
    expect(decodeStationCommand(retry)).toEqual(retry);
  });
});
