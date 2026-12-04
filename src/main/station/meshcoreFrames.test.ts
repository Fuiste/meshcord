import { describe, expect, it } from 'vitest';

import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import {
  commandFrame,
  CompanionFrameReader,
  decodeChannel,
  decodeMessage,
  decodeSelf,
  makeChannelSend,
} from './meshcoreFrames';
import { validateMeshcoreTcpTarget } from './meshcoreLink';
import { meshcoreRxGroupDigest, meshcoreSentGroupDigest } from './meshcoreRepeat';

describe('companion byte codec', () => {
  it('decodes concatenated frames split at every offset, including partial 16-bit lengths', () => {
    const large = Buffer.alloc(300, 0xab);
    const wire = Buffer.concat([
      Buffer.from([62, 1, 0, 10, 62, 44, 1]),
      large,
      Buffer.from([62, 1, 0, 0]),
    ]);
    for (let pos = 0; pos <= wire.length; pos++) {
      const bytes: Buffer[] = [];
      const reader = new CompanionFrameReader((frame) => bytes.push(frame));
      reader.push(wire.subarray(0, pos));
      reader.push(wire.subarray(pos));
      expect(bytes).toEqual([Buffer.from([10]), large, Buffer.from([0])]);
    }
    expect(commandFrame(large).subarray(0, 3)).toEqual(Buffer.from([60, 44, 1]));
  });
  it.each([
    [60, 1, 0],
    [62, 0, 0],
    [62, 1, 4],
  ])('rejects malformed or excessive lengths (%s %s %s)', (type, lo, hi) => {
    expect(() => {
      new CompanionFrameReader(() => {}).push(Buffer.from([type, lo, hi]));
    }).toThrow();
  });
  it('rejects invalid metadata and counts UTF-8 bytes when sending', () => {
    expect(() => decodeSelf(Buffer.alloc(60))).toThrow();
    expect(() => decodeChannel(Buffer.from([18, 1]), 0)).toThrow();
    expect(() => makeChannelSend(0, 1, '🧶'.repeat(40), 'x')).toThrow();
    expect(() => makeChannelSend(0, 2 ** 32, 'ok', 'x')).toThrow();
    expect(makeChannelSend(3, 0x01020304, 'ñ', 'x')).toEqual(
      Buffer.from([3, 0, 3, 4, 3, 2, 1, 0xc3, 0xb1]),
    );
  });
  it('retains V3 signal, sender time, signed room author and unknown path indicator', () => {
    const v3 = Buffer.from([
      16, 0xf3, 0, 0, 1, 2, 3, 4, 5, 6, 255, 2, 1, 2, 0, 0, 0x12, 0x34, 0x56, 0x78, 65,
    ]);
    expect(decodeMessage(v3, 'radio', new Map(), 1234)).toEqual({
      kind: 'direct',
      radioId: 'radio',
      peerPrefix: '010203040506',
      senderPrefix: '12345678',
      textType: 2,
      text: 'A',
      timestampSeconds: 513,
      observedAt: 1234,
      pathLength: 255,
      snr: -3.25,
    });
    expect(() => decodeMessage(v3.subarray(0, 16), 'radio', new Map(), 1234)).toThrow(/signed/);
  });
  it('validates bare hostnames and socket ports', () => {
    for (const host of ['127.0.0.1', '::1', 'radio.local', 'mesh-node'])
      expect(() => {
        validateMeshcoreTcpTarget({ host, port: 5000 });
      }).not.toThrow();
    for (const host of ['', '::1:bad/place', 'http://localhost', 'radio\nname', '-radio.local'])
      expect(() => {
        validateMeshcoreTcpTarget({ host, port: 5000 });
      }).toThrow();
    for (const port of [0, -1, 1.1, 65536, NaN])
      expect(() => {
        validateMeshcoreTcpTarget({ host: 'localhost', port });
      }).toThrow();
  });
});

describe('matching forwarded group text', () => {
  const radioKey = 'aabbcc' + '00'.repeat(29);
  const secret = Buffer.alloc(16, 0x44);
  const inner = encodeMeshcoreGroupText(secret, 123, 'abc: hello');
  const expected = meshcoreSentGroupDigest(secret, 'abc', 'hello', 123);
  it('matches the same ciphertext across changed multibyte paths and scoped floods', () => {
    for (const prefix of [
      [0x15, 1, 0x22],
      [0x15, 0x42, 0xaa, 0xbb, 0x33, 0x44],
      [0x14, 1, 2, 3, 4, 0x81, 1, 2, 3],
    ]) {
      expect(meshcoreRxGroupDigest(Buffer.concat([Buffer.from(prefix), inner]), radioKey)).toBe(
        expected,
      );
    }
  });
  it('rejects own origin, direct routes, reserved layouts, empty hops and malformed ciphertext', () => {
    for (const prefix of [
      [0x15, 0],
      [0x15, 2, 0xaa, 0xaa],
      [0x15, 0x41, 0xaa, 0xbb],
      [0x16, 1, 0xbb],
      [0x11, 1, 0xaa],
      [0x55, 1, 0xbb],
      [0x15, 0xc1, 1, 2, 3, 4],
      [0x15, 63, 2],
    ]) {
      expect(
        meshcoreRxGroupDigest(Buffer.concat([Buffer.from(prefix), inner]), radioKey),
      ).toBeUndefined();
    }
    expect(meshcoreRxGroupDigest(Buffer.from([0x15, 1, 0x22, 0, 1]), radioKey)).toBeUndefined();
  });
});
