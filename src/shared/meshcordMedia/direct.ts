import { bytesToHex } from '../hexBytes';

/** The VR3 fallback arrives as an authenticated MeshCore text DM. */
export function parseDirectRequest(text: string) {
  if (text.length > 166) return;
  const fields = text.trim().split(':');
  const [version, rawSid = '', want = '', sender = ''] = fields;
  if (
    version !== 'VR3' ||
    fields.length !== 4 ||
    !/^[0-9a-z]{1,7}$/.test(rawSid) ||
    !/^[0-9a-f]{12}$/i.test(sender)
  )
    return;
  const sid = parseInt(rawSid, 36);
  if (sid > 0xffffffff) return;
  if (want === 'a') return { sid, requester: sender.toLowerCase(), indices: undefined };
  if (!want.startsWith('m')) return;
  const set = new Set<number>();
  for (const range of want.slice(1).split('.')) {
    const fields = range.split('-');
    const [a = '', b = a] = fields;
    if (fields.length > 2 || !/^[0-9a-z]{1,2}$/.test(a) || !/^[0-9a-z]{1,2}$/.test(b)) return;
    const first = parseInt(a, 36),
      last = parseInt(b, 36);
    if (first > last || last >= 255) return;
    for (let i = first; i <= last; i++) set.add(i);
  }
  return { sid, requester: sender.toLowerCase(), indices: [...set].sort((a, b) => a - b) };
}

export interface DirectPeer {
  key: Uint8Array;
  packedLength?: number;
  path?: Uint8Array;
}
export function directRequestText(sid: number, key: Uint8Array, missing?: readonly number[]) {
  const prefix = 'VR3:' + sid.toString(36) + ':',
    suffix = ':' + bytesToHex(key.subarray(0, 6));
  const ranges: string[] = [];
  if (missing) {
    const sorted = [...new Set(missing)].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i++) {
      const first = sorted.at(i)!;
      let last = first;
      while (sorted.at(i + 1) === last + 1) {
        i++;
        last++;
      }
      const range =
        first === last ? first.toString(36) : first.toString(36) + '-' + last.toString(36);
      if ((prefix + 'm' + [...ranges, range].join('.') + suffix).length > 150) break;
      ranges.push(range);
    }
  }
  return prefix + (ranges.length ? 'm' + ranges.join('.') : 'a') + suffix;
}
export function hasDirectRoute(
  peer: DirectPeer,
): peer is DirectPeer & { path: Uint8Array; packedLength: number } {
  const n = peer.packedLength;
  return n !== undefined && Number.isInteger(n) && n >= 0 && n <= 63 && n === peer.path?.length;
}
export function directDestination(key: Uint8Array) {
  return key.length === 32 ? 'dm:' + bytesToHex(key) : undefined;
}
/** CMD_SEND_RAW_DATA takes a known direct route. The handset understands one-byte path hashes. */
export function rawMediaCommand(peer: DirectPeer, packet: Uint8Array): Uint8Array<ArrayBuffer> {
  if (!hasDirectRoute(peer))
    throw new Error('direct media requires a known meshcore route with one-byte path hashes');
  const { packedLength, path } = peer;
  const out = new Uint8Array(2 + path.length + packet.length);
  out.set([25, packedLength]);
  out.set(path, 2);
  out.set(packet, 2 + path.length);
  return out;
}
