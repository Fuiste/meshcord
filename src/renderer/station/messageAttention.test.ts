import { describe, expect, it } from 'vitest';

import { mentionMatcher, messagePreviewText, presentMessage } from './messageAttention';

const inbound = (text: string, name = 'Café Ridge', owner?: boolean) =>
  presentMessage({ text, direction: 'inbound' }, mentionMatcher(name), owner);

describe('local chat attention', () => {
  it('marks whole bracketed and plain names, including equivalent unicode and punctuation', () => {
    const row = inbound('hey @[Cafe\u0301 Ridge] and @CAFÉ RIDGE!');
    expect(row.attention).toBe('mention');
    expect(row.parts.filter((p) => p.mention).map((p) => p.text)).toEqual([
      '@[Café Ridge]',
      '@CAFÉ RIDGE',
    ]);
    expect(inbound('hi @A.+[B]!', 'A.+[B]').attention).toBe('mention');
  });
  it.each([
    'hello café ridge',
    '@Café Ridge-2',
    '@Café Ridges',
    'abc@Café Ridge',
    'hello @[Café Ridge Annex]',
    'https://host.example/@RPC',
    'ops@rpc.example',
    '@RPC.example',
  ])('ignores unrelated names, emails and URLs: %s', (text) => {
    expect(inbound(text, text.includes('afé') ? 'Café Ridge' : 'RPC').attention).toBeUndefined();
  });
  it('checks replies separately from the body and never flags an outgoing self mention', () => {
    expect(inbound('@[café ridge] confirm').attention).toBe('mention');
    expect(
      inbound('@[Café Ridge#1800000000] confirm', 'Café Ridge', false).attention,
    ).toBeUndefined();
    expect(inbound('@[Old Name#1800000000] confirm', 'New Name', true).attention).toBe('reply');
    expect(inbound('@[Café Ridge#1800000000] confirm').attention).toBe('mention');
    expect(inbound('@[Other#1800000000] copy @Café Ridge').attention).toBe('mention');
    expect(inbound('hey @Café Ridge', '').attention).toBeUndefined();
    const own = presentMessage(
      { text: 'hello @RPC', direction: 'outbound' },
      mentionMatcher('RPC'),
    );
    expect(own.attention).toBeUndefined();
    expect(own.parts.some((p) => p.mention)).toBe(false);
  });

  it('displays historical keyed mentions inline and in previews while preserving distinct names', () => {
    const text = '@[Hop42#1800000000] cc @[Café Ridge#1800000000123] and @[Hill#42]';
    const row = inbound(text);
    expect(row.quoted).toMatchObject({ targetName: 'Hop42', wireReplyKey: 1800000000 });
    expect(row.attention).toBe('mention');
    expect(row.parts.filter((p) => p.mention)).toEqual([{ text: '@[Café Ridge]', mention: true }]);
    expect(messagePreviewText(text)).toBe('@[Hop42] cc @[Café Ridge] and @[Hill#42]');
    const own = presentMessage({ text, direction: 'outbound' }, undefined);
    expect(own.parts.map((p) => p.text).join('')).toBe('cc @[Café Ridge] and @[Hill#42]');
    expect(own.attention).toBeUndefined();
  });

  it('leaves keyed-looking URL fragments and unbracketed numbers intact', () => {
    const url = 'https://example.org/q?to=@[RPC#1800000000]';
    const text = 'see ' + url + ' or ask @[RPC#1800000000] re #1800000000';
    expect(messagePreviewText(text)).toBe('see ' + url + ' or ask @[RPC] re #1800000000');
    expect(inbound(text, 'RPC').parts.find((part) => part.href)?.text).toBe(url);
  });
});
