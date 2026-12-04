import { Schema } from 'effect';
import type { SerialPort } from 'serialport';

import { asMeshcoreError, MeshcoreCompanionError } from './meshcoreByteLink';
import {
  connectMeshcoreTransport,
  type MeshcoreHandlers,
  type MeshcoreSession,
  scopedMeshcoreSession,
} from './meshcoreSession';
import type { MeshcoreByteTransport } from './meshcoreTransport';

const portInfo = Schema.Struct({
  path: Schema.NonEmptyString,
  manufacturer: Schema.optional(Schema.String),
  serialNumber: Schema.optional(Schema.String),
  vendorId: Schema.optional(Schema.String),
  productId: Schema.optional(Schema.String),
});
const decodePorts = Schema.decodeUnknownSync(Schema.Array(portInfo));
export type MeshcoreSerialPort = typeof portInfo.Type;

export interface MeshcoreSerialTarget {
  readonly path: string;
}

export async function listMeshcoreSerialPorts(): Promise<readonly MeshcoreSerialPort[]> {
  try {
    const { SerialPort } = await import('serialport');
    const ports = decodePorts(await SerialPort.list());
    return [...ports].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  } catch (cause) {
    throw asMeshcoreError(cause);
  }
}

function serialTransport(port: SerialPort): MeshcoreByteTransport {
  let opening: Promise<void> | undefined;
  return {
    stream: port,
    serial: true,
    open(onOpen) {
      opening = new Promise((resolve, reject) => {
        port.open((error) => {
          if (error) reject(error);
          else resolve();
        });
      });
      void opening.then(
        () => {
          onOpen(null);
        },
        (cause: unknown) => {
          onOpen(asMeshcoreError(cause));
        },
      );
    },
    async close() {
      // Native opens cannot be interrupted. Close the handle even if the OS granted it late.
      await opening?.catch(() => undefined);
      if (port.isOpen)
        await new Promise<void>((resolve, reject) => {
          port.close((error) => {
            if (error) reject(error);
            else resolve();
          });
        });
    },
  };
}

export async function connectMeshcoreSerial(
  target: MeshcoreSerialTarget,
  handlers: MeshcoreHandlers,
  signal?: AbortSignal,
): Promise<MeshcoreSession> {
  try {
    if (
      !target.path ||
      typeof target.path !== 'string' ||
      target.path.length > 1024 ||
      target.path.includes('\0')
    )
      throw new MeshcoreCompanionError({
        code: 'invalid',
        message: 'Invalid MeshCore serial port path',
      });
    signal?.throwIfAborted();
    const ports = await listMeshcoreSerialPorts();
    if (!ports.some((p) => p.path === target.path))
      throw new MeshcoreCompanionError({
        code: 'invalid',
        message: 'Selected serial port is no longer available',
      });
    const { SerialPort } = await import('serialport');
    signal?.throwIfAborted();
    const port = new SerialPort({
      path: target.path,
      baudRate: 115200,
      lock: true,
      autoOpen: false,
    });
    return await connectMeshcoreTransport(serialTransport(port), handlers, signal);
  } catch (cause) {
    throw asMeshcoreError(cause);
  }
}

export function openMeshcoreSerial(target: MeshcoreSerialTarget, handlers: MeshcoreHandlers) {
  return scopedMeshcoreSession((signal) => connectMeshcoreSerial(target, handlers, signal));
}
