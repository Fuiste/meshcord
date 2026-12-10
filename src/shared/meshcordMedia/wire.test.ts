import { describe, expect, it } from 'vitest';

import {
  acceptsBody,
  encodeData,
  encodeFetch,
  envelopeText,
  mediaOnlyRouting,
  parseData,
  parseEnvelope,
  parseFetch,
  photoObus,
} from './wire';

describe('Open TAK media interoperability', () => {
  it('recognizes versioned photo and voice announcements and bounds fields', () => {
    const e = parseEnvelope('VI1:79e6a5:14:10:46 IMAGE pier');
    expect(e).toMatchObject({
      kind: 'photo',
      mode: 40,
      packets: 36,
      measure: 150,
      caption: 'pier',
    });
    expect(envelopeText(e!)).toBe('VI1:79e6a5:14:10:46 IMAGE pier');
    expect(parseEnvelope('VE3:1:1:3:3')).toMatchObject({ kind: 'voice', mode: 1, packets: 3 });
    expect(parseEnvelope('VI1:zzzzzzz:14:1:46 IMAGE')).toBeUndefined();
    expect(parseEnvelope('VE3:1:14:1:1')).toBeUndefined();
  });
  it('uses network byte order for session ids and excludes retransmit salt', () => {
    const packet = encodeData(0x12345678, 2, new Uint8Array([9, 8]), 233);
    expect([...packet]).toEqual([0x57, 0x12, 0x34, 0x56, 0x78, 2, 9, 8, 233]);
    expect(parseData(packet)).toEqual({ sid: 0x12345678, index: 2, body: new Uint8Array([9, 8]) });
    expect(parseData(packet.subarray(0, 7))).toBeUndefined();
  });
  it('requests missing indices once and honors whole codec frames', () => {
    const request = encodeFetch(0x12345678, new Uint8Array([1, 2, 3, 4, 5, 6]), [2, 0, 2]);
    expect([...request]).toEqual([0x72, 0x12, 0x34, 0x56, 0x78, 3, 1, 2, 3, 4, 5, 6, 2, 0, 2]);
    expect(parseFetch(request)?.indices).toEqual([0, 2]);
    const env = parseEnvelope('VE3:1:1:3:3')!;
    expect(acceptsBody(env, 0, new Uint8Array(156))).toBe(true);
    expect(acceptsBody(env, 2, new Uint8Array(137))).toBe(false);
    expect(acceptsBody(env, 2, new Uint8Array(138))).toBe(true);
  });
  it('varies retries on the wire while preserving the Open TAK missing-index set', () => {
    const sid = 0x12345678;
    const key = Uint8Array.of(1, 2, 3, 4, 5, 6);
    const frame = encodeFetch(sid, key, [7, 1, 3, 3], 0x12);
    // The high nibble picks ordinal 3; the low nibble asks for three copies as salt.
    expect([...frame]).toEqual([
      0x72, 0x12, 0x34, 0x56, 0x78, 3, 1, 2, 3, 4, 5, 6, 6, 1, 3, 7, 3, 3, 3,
    ]);
    expect(parseFetch(frame)?.indices).toEqual([1, 3, 7]);

    const seen = new Set<string>();
    for (let attempt = 0; attempt < 16; attempt++) {
      const retry = encodeFetch(sid, key, [9], attempt);
      expect(parseFetch(retry)?.indices).toEqual([9]);
      seen.add(retry.join(','));
    }
    expect(seen.size).toBe(16);
    expect(() => encodeFetch(sid, key, undefined, 1)).toThrow(RangeError);
  });
  it('covers every missing packet of a full-size photo in bounded retry windows', () => {
    const key = new Uint8Array(6);
    const missing = Array.from({ length: 255 }, (_, index) => index);
    const covered = new Set<number>();
    expect([...encodeFetch(7, key)]).toEqual([0x72, 0, 0, 0, 7, 2, 0, 0, 0, 0, 0, 0, 0]);
    for (let attempt = 15; attempt < 18; attempt++) {
      const frame = encodeFetch(7, key, missing, attempt);
      expect(frame.length).toBe(13 + frame[12]);
      expect(frame.length).toBeLessThanOrEqual(13 + 140);
      for (const index of parseFetch(frame)!.indices!) covered.add(index);
    }
    expect([...covered].sort((a, b) => a - b)).toEqual(missing);
  });
  it('accepts full AV1 images behind both payload versions', () => {
    expect([...photoObus(new Uint8Array([2, 2, 4, 5, 6, 7]))]).toEqual([6, 7]);
    expect([...photoObus(new Uint8Array([1, 6, 7]))]).toEqual([6, 7]);
    expect(() => photoObus(new Uint8Array([2, 3, 4]))).toThrow();
  });
  it('requires active media-only routing and a transmit-capable, isolated radio2', () => {
    const profile = '> 911.150,250.000,7,5,rxtx,16 (auto)';
    const policy = '> tx.media radio2; active=radio2';
    expect(mediaOnlyRouting(profile, policy, '> off')).toBe(true);
    expect(mediaOnlyRouting(profile.replace('rxtx', 'rx'), policy, '> off')).toBe(false);
    expect(mediaOnlyRouting(profile, '> tx.media both; active=both', '> off')).toBe(false);
    expect(mediaOnlyRouting(profile, policy, '> on')).toBe(false);
  });
});
