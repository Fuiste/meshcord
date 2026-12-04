import { createHash } from 'node:crypto';

import type {
  ChannelChange,
  RadioChange,
  RadioSettings,
  SettingsCommand,
} from '../../shared/stationSettings';
import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';
import { firmwareSettings } from './meshcoreDeviceSettings';
import {
  decodeChannel,
  decodeSelf,
  meshcoreHashtagKey,
  type MeshcoreStationChannel,
  response,
} from './meshcoreFrames';
import { preferenceCommand, preferenceMatches, readPreferences } from './meshcorePreferences';

const hash = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const failure = (message: string, code: 'invalid' | 'rejected' | 'unknown' = 'rejected') =>
  new MeshcoreCompanionError({ code, message });
export const selfQuery = Buffer.concat([
  Buffer.from([1, 1, 0, 0, 0, 0, 0, 0]),
  Buffer.from('Meshcord'),
]);
const strip = (bytes: Buffer) => bytes.toString('utf8').split('\0')[0];
const slotVersion = (channel: MeshcoreStationChannel | undefined) =>
  channel ? hash(JSON.stringify([channel.slot, channel.name, channel.fingerprint])) : 'empty';
export type SettingsProjection = (channels: readonly MeshcoreStationChannel[]) => Promise<void>;
type Self = ReturnType<typeof decodeSelf>;

function label(value: string) {
  if (
    !value.trim() ||
    value.trim() !== value ||
    Buffer.byteLength(value) > 31 ||
    /\p{Cc}/u.test(value)
  )
    throw failure('Names must fit 31 UTF-8 bytes and contain no control characters', 'invalid');
  return value;
}
function channelCommand(slot: number, change: ChannelChange, previous: Buffer) {
  const packet = Buffer.alloc(50);
  packet[0] = 32;
  packet[1] = slot;
  if (change.type === 'remove') return packet;
  const name = label(change.name);
  if (change.type === 'hashtag' && (!name.startsWith('#') || name.length < 2))
    throw failure('A hashtag channel name starts with #', 'invalid');
  packet.write(name, 2, 31, 'utf8');
  if (change.type === 'rename') previous.copy(packet, 34, 34, 50);
  else if (change.type === 'private') Buffer.from(change.secret, 'hex').copy(packet, 34);
  else meshcoreHashtagKey(name).copy(packet, 34);
  if (packet.subarray(34).every((byte) => byte === 0))
    throw failure('A configured channel requires a nonzero 128-bit secret', 'invalid');
  return packet;
}
function radioCommand(change: RadioChange, settings: RadioSettings, seconds: number) {
  switch (change.type) {
    case 'name':
      return Buffer.concat([Buffer.from([8]), Buffer.from(label(change.name))]);
    case 'power': {
      if (change.dbm > settings.max_tx_power_dbm)
        throw failure('Requested power exceeds the reported radio maximum', 'invalid');
      return Buffer.from([12, change.dbm & 255]);
    }
    case 'position': {
      const b = Buffer.alloc(9);
      b[0] = 14;
      b.writeInt32LE(Math.round(change.latitude * 1e6), 1);
      b.writeInt32LE(Math.round(change.longitude * 1e6), 5);
      return b;
    }
    case 'clock_sync': {
      const b = Buffer.alloc(5);
      b[0] = 6;
      b.writeUInt32LE(seconds, 1);
      return b;
    }
    case 'advertise':
      return Buffer.from([7, Number(change.route === 'flood')]);
    case 'path_hash': {
      if (settings.path_hash_bytes === null)
        throw failure('Firmware did not report adjustable path hash width');
      return Buffer.from([61, 0, change.bytes - 1]);
    }
    case 'tune': {
      if (change.frequency_hz % 1000)
        throw failure('Frequency must be a whole number of kHz', 'invalid');
      if (settings.protocol >= 9 && settings.repeat_enabled === null)
        throw failure('Cannot preserve the current client repeat setting');
      const b = Buffer.alloc(settings.protocol >= 9 ? 12 : 11);
      b[0] = 11;
      b.writeUInt32LE(change.frequency_hz / 1000, 1);
      b.writeUInt32LE(change.bandwidth_hz, 5);
      b[9] = change.spreading;
      b[10] = change.coding;
      if (b.length > 11) b[11] = Number(settings.repeat_enabled);
      return b;
    }
    default:
      return preferenceCommand(change, settings.preferences);
  }
}
function matches(change: RadioChange, after: RadioSettings) {
  switch (change.type) {
    case 'name':
      return after.name === change.name;
    case 'position':
      return (
        Math.abs(after.latitude - change.latitude) <= 0.000002 &&
        Math.abs(after.longitude - change.longitude) <= 0.000002
      );
    case 'tune':
      return (
        after.frequency_hz !== null &&
        Math.abs(after.frequency_hz - change.frequency_hz) <= 1000 &&
        after.bandwidth_hz !== null &&
        Math.abs(after.bandwidth_hz - change.bandwidth_hz) <= 1 &&
        after.spreading === change.spreading &&
        after.coding === change.coding
      );
    case 'power':
      return after.tx_power_dbm === change.dbm;
    case 'path_hash':
      return after.path_hash_bytes === change.bytes;
    case 'clock_sync':
    case 'advertise':
      return true;
    default:
      return preferenceMatches(change, after.preferences);
  }
}
export function radioAdmin(
  link: MeshcoreLink,
  radioId: string,
  capacity: number,
  channels: Map<number, MeshcoreStationChannel>,
  secrets: Map<number, Buffer>,
  selfChanged: (self: Self) => void,
  rotate: (slot: number, work: () => Promise<void>, alreadyChanged?: boolean) => Promise<void>,
) {
  const firmware = firmwareSettings(link, radioId);
  async function snapshot(): Promise<RadioSettings> {
    const frame = await link.request(selfQuery, (code) => code === response.self);
    const self = decodeSelf(frame);
    if (self.radioId !== radioId) {
      link.close();
      throw failure('Companion identity changed');
    }
    selfChanged(self);
    const device = await link.request(Buffer.from([22, 3]), (code) => code === response.device);
    if (device.length < 2) throw failure('Truncated companion capabilities');
    const protocol = device[1];
    const fields = {
      radio_id: radioId,
      name: self.name,
      protocol,
      channel_capacity: capacity,
      preferences: await readPreferences(link, protocol, frame),
      model: device.length >= 60 ? strip(device.subarray(20, 60)) : null,
      firmware: device.length >= 80 ? strip(device.subarray(60, 80)) : null,
      frequency_hz: self.frequencyHz ?? null,
      bandwidth_hz: self.bandwidthHz ?? null,
      spreading: frame[56],
      coding: frame[57],
      tx_power_dbm: frame.readInt8(2),
      max_tx_power_dbm: frame.readInt8(3),
      latitude: frame.readInt32LE(36) / 1e6,
      longitude: frame.readInt32LE(40) / 1e6,
      repeat_enabled:
        protocol >= 9 && device.length >= 81 && device[80] <= 1 ? Boolean(device[80]) : null,
      path_hash_bytes:
        protocol >= 10 && device.length >= 82 && device[81] < 3 ? device[81] + 1 : null,
    };
    return {
      ...fields,
      revision: hash(JSON.stringify(fields)),
      channels: [...channels.values()]
        .sort((a, b) => a.slot - b.slot)
        .map((c) => ({
          slot: c.slot,
          name: c.name,
          fingerprint: c.fingerprint,
          revision: slotVersion(c),
        })),
    };
  }
  async function replaceSlot(slot: number, frame: Buffer, project: SettingsProjection) {
    const current = decodeChannel(frame, slot),
      previous = channels.get(slot);
    if (slotVersion(previous) === slotVersion(current)) return;
    const next = new Map(channels);
    if (current) next.set(slot, current);
    else next.delete(slot);
    // Keep the physical command lane until the durable key-to-timeline mapping exists.
    await project([...next.values()]);
    secrets.get(slot)?.fill(0);
    secrets.delete(slot);
    channels.delete(slot);
    if (current) {
      channels.set(slot, current);
      secrets.set(slot, Buffer.from(frame.subarray(34, 50)));
    }
  }
  async function getSlot(slot: number) {
    return link.request(Buffer.from([31, slot]), (code) => code === response.channel);
  }
  async function reconcileSlot(slot: number, frame: Buffer, project: SettingsProjection) {
    const known = channels.get(slot);
    const actual = decodeChannel(frame, slot);
    if (known?.fingerprint !== actual?.fingerprint) {
      await rotate(slot, () => replaceSlot(slot, frame, project), true);
    } else await replaceSlot(slot, frame, project);
  }
  return {
    clearWifi: (expected: string) =>
      link.serialize(async () => firmware.clearWifi(expected, (await snapshot()).protocol)),
    revealWifi: () => link.serialize(async () => firmware.revealWifi((await snapshot()).protocol)),
    device: (key: string) =>
      link.serialize(async () => firmware.read(key, (await snapshot()).protocol)),
    read: (project: SettingsProjection) =>
      link.serialize(async () => {
        for (let i = 0; i < capacity; i++) {
          const frame = await getSlot(i);
          try {
            await reconcileSlot(i, frame, project);
          } finally {
            frame.fill(0, 34);
          }
        }
        return snapshot();
      }),
    apply: (command: SettingsCommand, project: SettingsProjection, onTune: () => void) =>
      link.serialize(async () => {
        if (command.radio_id !== radioId) throw failure('Selected radio changed');
        const before = await snapshot();
        if (command.kind === 'device.configure')
          return firmware.write(
            command.change.key,
            command.change.value,
            command.expected_revision,
            before.protocol,
          );
        let handedOff = false;
        try {
          if (command.kind === 'radio.configure') {
            if (command.expected_revision !== before.revision)
              throw failure('Radio settings changed; refresh before applying');
            const seconds = Math.floor(Date.now() / 1000);
            const packet = radioCommand(command.change, before, seconds);
            if (command.change.type === 'tune') onTune();
            await link.request(packet, (code) => code === 0, true);
            handedOff = true;
            if (command.change.type === 'clock_sync') {
              const time = await link.request(Buffer.from([5]), (code) => code === 9);
              if (time.length !== 5 || Math.abs(time.readUInt32LE(1) - seconds) > 5)
                throw failure('Clock readback did not match');
            }
            const after = await snapshot();
            if (!matches(command.change, after))
              throw failure('Companion settings readback did not match');
            return {
              state: command.change.type === 'advertise' ? 'accepted' : 'verified',
              settings: after,
            };
          }
          const slot = command.slot;
          if (slot < 1 || slot >= capacity)
            throw failure('Choose a writable slot within this radio’s capacity', 'invalid');
          const current = await getSlot(slot);
          try {
            const previous = decodeChannel(current, slot);
            if (slotVersion(previous) !== command.expected_slot) {
              await reconcileSlot(slot, current, project);
              throw failure('Channel slot changed; refresh before applying');
            }
            if (!previous && (command.change.type === 'rename' || command.change.type === 'remove'))
              throw failure('The selected channel slot is empty');
            const packet = channelCommand(slot, command.change, current);
            try {
              const write = async () => {
                await link.request(packet, (code) => code === 0, true);
                handedOff = true;
                const verified = await getSlot(slot);
                try {
                  const same =
                    strip(verified.subarray(2, 34)) === strip(packet.subarray(2, 34)) &&
                    verified.subarray(34, 50).equals(packet.subarray(34, 50));
                  await replaceSlot(slot, verified, project);
                  if (!same) throw failure('Channel readback did not match');
                } finally {
                  verified.fill(0, 34);
                }
              };
              if (current.subarray(34, 50).equals(packet.subarray(34, 50))) await write();
              else await rotate(slot, write);
            } finally {
              packet.fill(0, 34);
            }
          } finally {
            current.fill(0, 34);
          }
          return { state: 'verified', settings: await snapshot() };
        } catch (cause) {
          if (handedOff) {
            link.close();
            throw failure(
              'Companion accepted the write but verification did not complete; reconnect to inspect',
              'unknown',
            );
          }
          throw cause;
        }
      }),
  };
}
