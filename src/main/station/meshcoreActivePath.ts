import { randomInt } from 'node:crypto';

import { meshcoreRadioContactRoute } from '../../shared/meshcorePathHash';
import { MeshcoreCompanionError } from './meshcoreByteLink';

const invalid = (message: string) => new MeshcoreCompanionError({ code: 'rejected', message });
export function readDiscovery(bytes: Buffer) {
  let offset = 0;
  function path() {
    if (offset >= bytes.length) throw invalid('Truncated discovered path');
    const format = meshcoreRadioContactRoute(bytes[offset++]);
    if (!format) throw invalid('Unknown discovered path format');
    const size = format.hopCount * format.hashSizeBytes;
    if (size > 64 || offset + size > bytes.length) throw invalid('Invalid discovered hop count');
    const hops = Array.from({ length: format.hopCount }, (_, i) =>
      bytes.toString(
        'hex',
        offset + i * format.hashSizeBytes,
        offset + (i + 1) * format.hashSizeBytes,
      ),
    );
    offset += size;
    return { hash_bytes: format.hashSizeBytes, hops };
  }
  const outbound = path(),
    inbound = path();
  if (offset !== bytes.length) throw invalid('Unexpected trailing path bytes');
  return { outbound, inbound };
}
export type Discovery = ReturnType<typeof readDiscovery>;
export function traceRequest(peer: string, route: Discovery) {
  const multi = route.outbound.hops.length + route.inbound.hops.length > 0;
  const sizes = [route.outbound, route.inbound]
    .filter((path) => path.hops.length > 0)
    .map((path) => path.hash_bytes);
  const size = multi ? Math.min(2, ...sizes) : 8;
  const flags = Math.log2(size);
  const hashes = [...route.outbound.hops, peer, ...route.inbound.hops].map((h) =>
    h.slice(0, size * 2),
  );
  if (hashes.length > 64 || hashes.length * size > 160)
    throw invalid('Discovered round trip is too long for a trace');
  const tag = randomInt(0x100000000),
    auth = randomInt(0x100000000);
  const header = Buffer.alloc(10);
  header[0] = 36;
  header.writeUInt32LE(tag, 1);
  header.writeUInt32LE(auth, 5);
  header[9] = flags;
  const path = Buffer.from(hashes.join(''), 'hex');
  return { tag, auth, size, flags, hashes, path, command: Buffer.concat([header, path]) };
}
export function matchTrace(frame: Buffer, trace: ReturnType<typeof traceRequest>) {
  if (
    frame.length < 13 ||
    frame[0] !== 0x89 ||
    frame.readUInt32LE(4) !== trace.tag ||
    frame.readUInt32LE(8) !== trace.auth
  )
    return null;
  const size = frame[2],
    hops = trace.hashes.length;
  if (
    frame[3] !== trace.flags ||
    size !== trace.path.length ||
    frame.length !== 13 + size + hops ||
    !frame.subarray(12, 12 + size).equals(trace.path)
  )
    throw invalid('Trace route readback did not match the requested path');
  return {
    hash_bytes: trace.size,
    hops: trace.hashes.map((hash, i) => ({ hash, snr_db: frame.readInt8(12 + size + i) / 4 })),
    return_snr_db: frame.readInt8(frame.length - 1) / 4,
  };
}
