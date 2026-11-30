import { describe, expect, it } from 'vitest';

import { directRequestText, parseDirectRequest, rawMediaCommand } from './direct';

describe('VR3 and raw direct media', () => {
  const key = new Uint8Array(32).fill(15);
  it('round trips the handset ranges and bounds the discovery request', () => {
    const text = directRequestText(123, key, [1, 2, 3, 7, 7]);
    expect(text).toBe('VR3:3f:m1-3.7:0f0f0f0f0f0f');
    expect(parseDirectRequest(text)?.indices).toEqual([1, 2, 3, 7]);
    expect(parseDirectRequest(directRequestText(123, key))?.indices).toBeUndefined();
    const gaps = Array.from({ length: 128 }, (_, i) => 2 * i);
    expect(directRequestText(123, key, gaps).length).toBeLessThanOrEqual(150);
    expect(parseDirectRequest('VR3:3f:m0-zz:0f0f0f0f0f0f')).toBeUndefined();
    expect(parseDirectRequest('VR3:3f:m9-1:0f0f0f0f0f0f')).toBeUndefined();
    expect(parseDirectRequest('VR3:3f:a:0f0f0f0f0f0f:more')).toBeUndefined();
  });
  it('preserves direct and zero-hop routes and rejects ambiguous or incompatible path lengths', () => {
    const payload = new Uint8Array([86, 0, 0, 0, 3, 0, 9]);
    expect([...rawMediaCommand({ key, packedLength: 0, path: new Uint8Array() }, payload)]).toEqual(
      [25, 0, ...payload],
    );
    expect([
      ...rawMediaCommand({ key, packedLength: 2, path: new Uint8Array([4, 5]) }, payload),
    ]).toEqual([25, 2, 4, 5, ...payload]);
    expect(() => rawMediaCommand({ key }, payload)).toThrow('known meshcore route');
    expect(() =>
      rawMediaCommand({ key, packedLength: 65, path: new Uint8Array([4, 5]) }, payload),
    ).toThrow('one-byte path hashes');
  });
});
