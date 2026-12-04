import { expect, it } from 'vitest';

import { openStationStore } from './store';

it('keeps unread watermarks across a mute and counts only eligible receivers', () => {
  const db = openStationStore(':memory:');
  try {
    const radio_id = 'ba'.repeat(32),
      other = 'cd'.repeat(32);
    const channel = db.saveChannel({
      radio_id,
      channel_index: 1,
      fingerprint: 'fixture',
      name: 'local',
    });
    const frame = {
      conversation_id: channel.conversation_id,
      frame_id: 'frame',
      timestamp: 1,
      sender: 'peer',
      text: 'hello',
    };
    db.receive(frame);
    const cmd = {
      kind: 'chat.mute' as const,
      command_id: 'mute',
      conversation_id: channel.conversation_id,
      radio_id,
      muted: true,
    };
    expect(db.snapshot().unread_groups).toMatchObject([
      { radio_id, group_name: 'channels', unread_count: 1 },
    ]);
    expect(db.applyLocalControl({ ...cmd, radio_id: other, command_id: 'other' }).entry.state).toBe(
      'failed',
    );
    db.applyLocalControl(cmd);
    expect(db.snapshot()).toMatchObject({
      unread_groups: [],
      conversations: [
        {
          unread_count: 1,
          muted: true,
          last_message_direction: 'inbound',
          last_message_imported: false,
        },
      ],
    });
    expect(db.applyLocalControl(cmd).created).toBe(false);
    db.applyLocalControl({ ...cmd, command_id: 'unmute', muted: false });
    expect(db.snapshot().unread_groups).toHaveLength(1);
  } finally {
    db.close();
  }
});
