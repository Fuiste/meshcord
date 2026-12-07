import { setTimeout as delay } from 'node:timers/promises';

import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';
import { decodeContact } from './meshcoreContacts';
import { decodeSelf } from './meshcoreFrames';
import { selfQuery } from './meshcoreSettings';
import { verifiedAdvert } from './verifiedAdvert';

const fail = (message: string, code: 'rejected' | 'unknown' = 'rejected') =>
  new MeshcoreCompanionError({ code, message });
async function requireFreeSlot(link: MeshcoreLink) {
  const info = await link.request(Buffer.from([22, 3]), (c) => c === 13);
  const capacity = info.length >= 4 && info[1] >= 3 ? info[2] * 2 : 0;
  if (!capacity) throw fail('This companion does not report its address book capacity');
  let count: number | undefined;
  // The start frame reports total occupancy even when no rows pass the since filter.
  await link.request(
    Buffer.from([4, 255, 255, 255, 255]),
    (c) => c === 4,
    false,
    (frame) => {
      if (frame[0] === 2 && frame.length === 5 && count === undefined) {
        count = frame.readUInt32LE(1);
        return true;
      }
      return frame[0] === 3;
    },
  );
  if (count === undefined || count >= capacity)
    throw fail('No verified free contact slot on this radio');
}
export function advertImporter(link: MeshcoreLink) {
  let watch:
    { key: string; timestamp: number; type: number; name: string; frame?: Buffer } | undefined;
  function accept(frame: Buffer) {
    if (
      frame[0] !== 0x8a ||
      !watch ||
      frame.length !== 148 ||
      frame.subarray(1, 33).toString('hex') !== watch.key
    )
      return;
    const record = decodeContact(frame);
    if (
      record.publicKey === watch.key &&
      record.lastAdvertSeconds === watch.timestamp &&
      record.type === watch.type &&
      record.name === watch.name
    )
      watch.frame = Buffer.from(frame);
  }
  async function read(key: Buffer) {
    try {
      const frame = await link.request(Buffer.concat([Buffer.from([30]), key]), (c) => c === 3);
      if (frame.length < 144 || !frame.subarray(1, 33).equals(key))
        throw fail('Contact readback did not match the selected full public key', 'unknown');
      return decodeContact(frame);
    } catch (error) {
      if (error instanceof MeshcoreCompanionError && error.radioError === 2) return;
      throw error;
    }
  }
  async function save(radio: string, peer: string, raw: Uint8Array | null) {
    const key = Buffer.from(peer, 'hex');
    if (decodeSelf(await link.request(selfQuery, (c) => c === 5)).radioId !== radio)
      throw fail('The connected radio identity changed');
    const existing = await read(key);
    if (existing) return existing;
    if (!raw) throw fail('Contact is absent from the radio and no signed advert is available');
    const adv = verifiedAdvert(raw);
    if (adv?.key !== peer || peer === radio)
      throw fail('A verified advert from this node and radio is required');
    await requireFreeSlot(link);
    const pending = {
      key: peer,
      timestamp: adv.timestamp,
      type: adv.type,
      name: adv.name,
      frame: undefined as Buffer | undefined,
    };
    watch = pending;
    try {
      await link.request(Buffer.concat([Buffer.from([18]), Buffer.from(raw)]), (c) => c === 0);
      for (const pause of [0, 50, 150, 350, 650]) {
        if (pause) await delay(pause);
        const restored = await read(key);
        if (restored) return restored;
        if (pending.frame) {
          // Manual-add firmware returns its complete contact record after authenticating the advert.
          const command = Buffer.from(pending.frame);
          command[0] = 9;
          await link.request(command, (c) => c === 0);
          const saved = await read(key);
          if (saved) return saved;
          break;
        }
      }
      throw fail(
        'Companion accepted the advert but the contact was not verified in its address book',
        'unknown',
      );
    } finally {
      watch = undefined;
    }
  }
  return {
    accept,
    save: (radio: string, peer: string, raw: Uint8Array | null) =>
      link.serialize(() => save(radio, peer, raw)),
  };
}
