import { describe, expect, it } from 'vitest';

import { mentionMatcher, presentMessage } from './messageAttention';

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
});
