import { expect, it } from 'vitest';

import { matchTrace, readDiscovery, traceRequest } from './meshcoreActivePath';

const peer = '42'.repeat(32);
it('uses the actual return path and preserves the strongest available common hash width', () => {
  const route = readDiscovery(Buffer.from([0x81, 1, 2, 3, 0x41, 4, 5]));
  expect(traceRequest(peer, route).hashes).toEqual(['0102', '4242', '0405']);
  const oneWay = readDiscovery(Buffer.from([0, 0x81, 1, 2, 3]));
  expect(traceRequest(peer, oneWay).hashes).toEqual(['4242', '0102']);
  expect(traceRequest(peer, readDiscovery(Buffer.from([0, 0]))).hashes).toEqual(['42'.repeat(8)]);
});
it('rejects incomplete, reserved, oversized or trailing discovery bytes', () => {
  for (const bytes of [[1], [0xc0, 0], [0x96, ...Array<number>(66).fill(2), 0], [0, 0, 1]]) {
    expect(() => readDiscovery(Buffer.from(bytes))).toThrow();
  }
});
it('requires the returned trace tag, auth, exact route and one snr per hop', () => {
  const trace = traceRequest(peer, readDiscovery(Buffer.from([0, 0])));
  const frame = Buffer.concat([
    Buffer.from([0x89, 0, 8, 3]),
    trace.command.subarray(1, 9),
    trace.path,
    Buffer.from([-8, 12]),
  ]);
  expect(matchTrace(frame, trace)).toMatchObject({
    hops: [{ hash: '42'.repeat(8), snr_db: -2 }],
    return_snr_db: 3,
  });
  const other = Buffer.from(frame);
  other[8] ^= 1;
  expect(matchTrace(other, trace)).toBeNull();
  expect(() => matchTrace(frame.subarray(0, -1), trace)).toThrow();
  const changed = Buffer.from(frame);
  changed[12] ^= 1;
  expect(() => matchTrace(changed, trace)).toThrow();
});
