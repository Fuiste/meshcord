import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';

export interface MeshcoreStatsSample {
  readonly kind: 'sample';
  readonly noiseFloorDbm?: number;
  readonly lastRssiDbm?: number;
  readonly lastSnrDb?: number;
  readonly rxAirtimeSeconds: number;
  readonly txAirtimeSeconds: number;
  readonly rxPackets: number;
  readonly uptimeSeconds: number;
}

export type MeshcoreRadioStats = MeshcoreStatsSample | { kind: 'busy' | 'unsupported' };

export async function pollMeshcoreStats(
  link: MeshcoreLink,
  firmwareVersion: number,
): Promise<MeshcoreRadioStats> {
  if (firmwareVersion < 8) return { kind: 'unsupported' };
  const packets: Buffer[] = [];
  try {
    // Each poll yields the command lane between queries. Queued chat, inbox and device
    // commands take precedence over completing a sample.
    for (const [kind, size] of [
      [0, 11],
      [1, 14],
      [2, 26],
    ]) {
      const packet = await link.tryIdle(() =>
        link.request(Buffer.from([56, kind]), (code) => code === 24),
      );
      if (!packet) return { kind: 'busy' };
      if (packet[1] !== kind || packet.length < size) {
        const error = new MeshcoreCompanionError({
          code: 'disconnected',
          message: 'Unexpected MeshCore stats reply',
        });
        link.close(error);
        throw error;
      }
      packets.push(packet);
    }
  } catch (error) {
    if (
      error instanceof MeshcoreCompanionError &&
      error.code === 'rejected' &&
      (error.disabled || error.radioError === 1 || error.radioError === 6)
    )
      return { kind: 'unsupported' };
    throw error;
  }
  const [core, radio, packet] = packets;
  const count = packet.readUInt32LE(2);
  const noiseFloor = radio.readInt16LE(2);
  const rssi = radio.readInt8(4);
  return {
    kind: 'sample',
    uptimeSeconds: core.readUInt32LE(4),
    rxPackets: count,
    txAirtimeSeconds: radio.readUInt32LE(6),
    rxAirtimeSeconds: radio.readUInt32LE(10),
    ...(noiseFloor < 0 && noiseFloor >= -200 ? { noiseFloorDbm: noiseFloor } : {}),
    ...(count > 0 && rssi < 0 ? { lastRssiDbm: rssi, lastSnrDb: radio.readInt8(5) / 4 } : {}),
  };
}
