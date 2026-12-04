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

/** Only the selected repeater's matching tagged reply can complete this request. */
export function regionLookup(link: MeshcoreLink) {
  let pending: { tag?: number; done: (value: Buffer | Error) => void } | undefined;
  return {
    accept(frame: Buffer) {
      if (frame[0] !== 0x8c || !pending) return false;
      if (frame.length >= 6 && pending.tag !== undefined && frame.readUInt32LE(2) === pending.tag)
        pending.done(Buffer.from(frame));
      return true;
    },
    close() {
      pending?.done(fail('Radio disconnected during region lookup', 'unknown'));
    },
    async read(peer: string, route?: Discovery) {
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
          if (!outbound || outbound.hopCount * outbound.hashSizeBytes > 64)
            throw fail('The repeater needs a known direct route');
          if (outbound.hopCount && !route)
            throw fail('Discover the return route before querying a multi-hop repeater');
          const back = route?.inbound;
          const hops = Buffer.from(back?.hops.join('') ?? '', 'hex');
          const path = back ? ((back.hash_bytes - 1) << 6) | back.hops.length : 0;
          pending = { done };
          return link.request(
            Buffer.concat([Buffer.from([57]), key, Buffer.from([1, path]), hops]),
            (code) => code === 6,
            true,
            (frame) => {
              // A USB read may contain both the SENT receipt and the binary response.
              if (frame[0] === 6 && frame.length === 10 && frame[1] === 0 && pending) {
                const tag = frame.readUInt32LE(2);
                if (tag !== 0) pending.tag = tag;
              }
              return false;
            },
          );
        });
        if (!pending?.tag || sent[1] !== 0)
          throw fail('Companion supplied no correlated direct region receipt', 'unknown');
        timer = setTimeout(
          () => {
            done(fail('No tagged region reply before timeout', 'unknown'));
          },
          Math.min(120_000, Math.max(12_000, sent.readUInt32LE(6) + 5_000)),
        );
        const value = await reply;
        if (value instanceof Error) throw value;
        return decodeRegions(value);
      } finally {
        pending = undefined;
        if (timer) clearTimeout(timer);
      }
    },
  };
}
