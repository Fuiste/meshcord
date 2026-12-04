import { describe, expect, it } from 'vitest';

import { chatterContour, chatterIdentity } from './chatterContour';

const conversation = { radio_id: 'AB', kind: 'direct', peer_type: 1, peer_key: 'CD' } as const;

describe('chatter contour glyphs', () => {
  it('keeps the same radio glyph across direct chats, reconnects and display-name changes', () => {
    const outbound = chatterIdentity({ direction: 'outbound', sender: 'old name' }, conversation);
    expect(chatterIdentity({ direction: 'outbound', sender: 'new name' }, conversation)).toBe(
      outbound,
    );
    expect(
      chatterIdentity(
        { direction: 'inbound', sender: 'a contact' },
        { ...conversation, peer_key: 'ab' },
      ),
    ).toBe(outbound);
    expect(chatterIdentity({ direction: 'inbound', sender: 'old contact' }, conversation)).toBe(
      'key:cd',
    );
  });

  it('uses individual advertised names for channels and room participants', () => {
    const channel = { ...conversation, kind: 'channel' as const };
    const room = { ...conversation, peer_type: 3 };
    const name = chatterIdentity({ direction: 'inbound', sender: ' CAFE\u0301 ' }, channel);
    expect(chatterIdentity({ direction: 'inbound', sender: 'café' }, room)).toBe(name);
    expect(chatterIdentity({ direction: 'inbound', sender: 'cedar' }, room)).not.toBe(name);
  });

  it('draws three stable, distinct closed contours from the full identity', () => {
    const first = chatterContour('name:ridgeway');
    expect(first).toEqual(chatterContour('name:ridgeway'));
    expect(first.paths.every((path) => /^M[\d .Q]+Z$/.test(path))).toBe(true);
    expect(new Set(first.paths).size).toBe(3);
    expect(chatterContour('name:ridgeview').paths).not.toEqual(first.paths);
    expect(chatterContour('key:ridgeway').paths).not.toEqual(first.paths);
  });
});
