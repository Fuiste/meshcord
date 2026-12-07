import { meshcoreRadioContactRoute } from '../../shared/meshcorePathHash';
import { isChannelScope } from '../../shared/stationChannelScope';
import type { Discovery } from './meshcoreActivePath';
import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';

const fail = (message: string, code: 'rejected' | 'unknown' = 'rejected') =>
  new MeshcoreCompanionError({ code, message });

function decodeRegions(frame: Buffer) {
  if (frame.length < 10) throw fail('Truncated region reply');
  const bytes = frame.subarray(10);
  const nul = bytes.indexOf(0);
  const names = nul < 0 ? bytes : bytes.subarray(0, nul);
  if (
    (nul >= 0 && bytes.subarray(nul).some((byte) => byte !== 0)) ||
    names.some((byte) => byte < 32 || byte > 126)
  )
    throw fail('Invalid region list from the repeater');
  const regions = new Set<string>();
  for (const raw of names.toString('ascii').split(',')) {
    const name = raw.trim();
    if (!name || name === '*' || name.startsWith('$')) continue;
    const scope = name.startsWith('#') ? name : '#' + name;
    if (isChannelScope(scope)) regions.add(scope);
  }
  return {
    regions: [...regions],
    repeater_clock_seconds: frame.readUInt32LE(6),
    observed_at: Date.now(),
  };
}

function decodeAccessList(frame: Buffer) {
  if (frame.length < 6 || (frame.length - 6) % 7 !== 0) throw fail('Invalid repeater access list');
  const entries = [];
  for (let offset = 6; offset < frame.length; offset += 7) {
    entries.push({
      prefix: frame.subarray(offset, offset + 6).toString('hex'),
      permissions: frame[offset + 6],
    });
  }
  return { observed_at: Date.now(), entries };
}

/** The companion shares a tagged binary reply slot across these two request types. */
export function repeaterBinaryQueries(link: MeshcoreLink) {
  let pending: { tag?: number; done: (value: Buffer | Error) => void } | undefined;
  async function read(peer: string, request: 'regions' | 'acl', route?: Discovery) {
    let done: (value: Buffer | Error) => void = () => {};
    const reply = new Promise<Buffer | Error>((resolve) => {
      done = resolve;
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const sent = await link.serialize(async () => {
        const key = Buffer.from(peer, 'hex');
        const contact = await link.request(
          Buffer.concat([Buffer.from([30]), key]),
          (code) => code === 3,
        );
        if (contact.length < 100 || !key.equals(contact.subarray(1, 33)) || contact[33] !== 2)
          throw fail('Select a repeater stored on this radio');
        const outbound = meshcoreRadioContactRoute(contact[35]);
        if (request === 'regions' && (!outbound || outbound.hopCount * outbound.hashSizeBytes > 64))
          throw fail('The repeater needs a known direct route');
        if (request === 'regions' && outbound?.hopCount && !route)
          throw fail('Discover the return route before querying a multi-hop repeater');
        const back = route?.inbound;
        const hops = Buffer.from(back?.hops.join('') ?? '', 'hex');
        const path = back ? ((back.hash_bytes - 1) << 6) | back.hops.length : 0;
        pending = { done };
        return link.request(
          request === 'regions'
            ? Buffer.concat([Buffer.from([57]), key, Buffer.from([1, path]), hops])
            : Buffer.concat([Buffer.from([50]), key, Buffer.from([5, 0, 0])]),
          (code) => code === 6,
          true,
          (frame) => {
            // A USB read may contain both the SENT receipt and the binary response.
            if (
              frame[0] === 6 &&
              frame.length === 10 &&
              (request === 'acl' || frame[1] === 0) &&
              pending
            ) {
              const tag = frame.readUInt32LE(2);
              if (tag !== 0) pending.tag = tag;
            }
            return false;
          },
        );
      });
      if (!pending?.tag || (request === 'regions' && sent[1] !== 0))
        throw fail('Companion supplied no correlated binary request receipt', 'unknown');
      timer = setTimeout(
        () => {
          done(fail('No tagged repeater reply before timeout', 'unknown'));
        },
        Math.min(120_000, Math.max(12_000, sent.readUInt32LE(6) + 5_000)),
      );
      const value = await reply;
      if (value instanceof Error) throw value;
      return value;
    } finally {
      pending = undefined;
      if (timer) clearTimeout(timer);
    }
  }
  return {
    accept(frame: Buffer) {
      if (frame[0] !== 0x8c || !pending) return false;
      if (frame.length >= 6 && pending.tag !== undefined && frame.readUInt32LE(2) === pending.tag)
        pending.done(Buffer.from(frame));
      return true;
    },
    close() {
      pending?.done(fail('Radio disconnected during repeater lookup', 'unknown'));
    },
    readRegions: async (peer: string, route?: Discovery) =>
      decodeRegions(await read(peer, 'regions', route)),
    readAccessList: async (peer: string) => decodeAccessList(await read(peer, 'acl')),
  };
}
