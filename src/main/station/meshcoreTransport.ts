import { Socket } from 'node:net';
import type { Duplex } from 'node:stream';

import { maxCompanionFrameLength } from './meshcoreFrames';

export interface MeshcoreByteTransport {
  readonly stream: Duplex;
  readonly serial?: boolean;
  /** GATT delivers one complete companion frame per notification. */
  readonly packet?: boolean;
  readonly openTimeoutMs?: number;
  open(onOpen: (error: Error | null) => void): void;
  close(): Promise<void>;
}

/** USB companions can emit a ROM boot banner before their first framed response. Retain
 * at most two trailing header bytes while looking for that response. Once synchronized,
 * the common frame reader handles the rest of the stream strictly. */
export function skipSerialPreamble(consume: (bytes: Buffer) => void) {
  let prefix: Buffer | undefined;
  let synchronized = false;
  return (chunk: Buffer): void => {
    if (synchronized) {
      consume(chunk);
      return;
    }
    const bytes = prefix ? Buffer.concat([prefix, chunk]) : chunk;
    prefix = undefined;
    let offset = bytes.indexOf(0x3e);
    while (offset >= 0) {
      if (offset + 3 > bytes.length) {
        prefix = Buffer.from(bytes.subarray(offset));
        return;
      }
      const length = bytes.readUInt16LE(offset + 1);
      if (length > 0 && length <= maxCompanionFrameLength) {
        synchronized = true;
        consume(bytes.subarray(offset));
        return;
      }
      offset = bytes.indexOf(0x3e, offset + 1);
    }
  };
}

export function meshcoreSocketTransport(host: string, port: number): MeshcoreByteTransport {
  const socket = new Socket();
  socket.setNoDelay(true);
  return {
    stream: socket,
    open(onOpen) {
      socket.connect(port, host, () => {
        onOpen(null);
      });
    },
    close() {
      if (socket.closed) return Promise.resolve();
      return new Promise((resolve) => {
        socket.once('close', () => {
          resolve();
        });
        socket.destroy();
      });
    },
  };
}
