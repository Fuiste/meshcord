import { type ChildProcessWithoutNullStreams, execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import { promisify } from 'node:util';

import { Schema } from 'effect';

import { BluetoothAddress, BluetoothScan } from '../../shared/stationBluetooth';
import { StationFailure } from './failure';
import { MeshcoreCompanionError } from './meshcoreByteLink';
import { maxCompanionFrameLength } from './meshcoreFrames';
import {
  connectMeshcoreTransport,
  type MeshcoreHandlers,
  scopedMeshcoreSession,
} from './meshcoreSession';
import type { MeshcoreByteTransport } from './meshcoreTransport';

const run = promisify(execFile);
const checked = Schema.decodeUnknownSync(BluetoothAddress);
export interface BleProgram {
  invoke(
    args: readonly string[],
    timeout: number,
    signal?: AbortSignal,
  ): Promise<{ stdout: string }>;
  connect(address: string): ChildProcessWithoutNullStreams;
}
function nativeProgram(): BleProgram {
  if (process.platform !== 'win32' || process.arch !== 'x64')
    throw new StationFailure({
      code: 'unsupported',
      message: 'This build provides native bluetooth on Windows x64',
    });
  const file = join(__dirname, 'meshcord-ble.exe');
  return {
    invoke: (args, timeout, signal) =>
      run(file, args, { windowsHide: true, timeout, signal, maxBuffer: 262144 }),
    connect: (address) =>
      spawn(file, ['connect', checked(address)], { windowsHide: true, stdio: 'pipe' }),
  };
}
function diagnostic(stderr: unknown) {
  return typeof stderr === 'string'
    ? stderr
        .replace(/\p{Cc}/gu, ' ')
        .trim()
        .slice(0, 200)
    : '';
}
async function invoke(program: BleProgram, args: string[], timeout: number, signal?: AbortSignal) {
  try {
    const { stdout } = await program.invoke(args, timeout, signal);
    return stdout.trim();
  } catch (cause) {
    const native =
      cause && typeof cause === 'object' && 'stderr' in cause ? diagnostic(cause.stderr) : '';
    throw new StationFailure({
      code: 'unavailable',
      message: native || 'Windows bluetooth helper unavailable or timed out',
    });
  }
}
export async function scanBluetooth(signal?: AbortSignal, program = nativeProgram()) {
  const output = await invoke(program, ['scan'], 15000, signal);
  const devices = output ? output.split(/\r?\n/).map((line) => JSON.parse(line) as unknown) : [];
  return Schema.decodeUnknownSync(BluetoothScan)({ devices });
}
export async function pairBluetooth(
  address: string,
  signal?: AbortSignal,
  program = nativeProgram(),
) {
  const out = await invoke(program, ['pair', checked(address)], 90000, signal);
  if (out !== 'PAIRED')
    throw new StationFailure({ code: 'conflict', message: 'Windows did not confirm pairing' });
  return { address, paired: true };
}
/** Raw transport values maintain GATT notification boundaries all the way to the command arbiter. */
export function bluetoothTransport(
  address: string,
  program = nativeProgram(),
): MeshcoreByteTransport {
  checked(address);
  let child: ChildProcessWithoutNullStreams | undefined;
  let exited: Promise<void> | undefined;
  let ready = false,
    closing = false;
  const stream = new Duplex({
    readableObjectMode: true,
    read() {
      child?.stdout.resume();
    },
    write(bytes: Buffer, _encoding, done) {
      if (!ready || !child || closing) {
        done(new Error('Bluetooth session is closed'));
        return;
      }
      child.stdin.write('WRITE ' + bytes.toString('base64') + '\n', done);
    },
  });
  return {
    packet: true,
    openTimeoutMs: 30000,
    stream,
    open(onOpen) {
      const process = program.connect(address);
      child = process;
      let line = '',
        stderr = '';
      function fail(message: string) {
        if (closing) return;
        stream.destroy(
          new MeshcoreCompanionError({ code: ready ? 'disconnected' : 'rejected', message }),
        );
      }
      exited = new Promise<void>((resolve) => {
        process.once('close', () => {
          resolve();
          fail(diagnostic(stderr) || 'Bluetooth companion disconnected');
        });
      });
      process.on('error', () => {
        fail('Windows bluetooth helper unavailable');
      });
      process.stdin.on('error', () => {
        fail('Bluetooth command pipe closed');
      });
      process.stdout.on('error', () => {
        fail('Bluetooth notification pipe closed');
      });
      process.stderr.on('data', (bytes: Buffer) => {
        if (stderr.length < 256) stderr += bytes.toString('utf8', 0, 256);
      });
      process.stdout.setEncoding('utf8');
      process.stdout.on('data', (chunk: string) => {
        const lines = (line + chunk).split('\n');
        line = lines.pop()!;
        if (line.length > 1400) {
          fail('Oversized bluetooth helper message');
          return;
        }
        for (const raw of lines) {
          const value = raw.trimEnd();
          if (value === 'READY' && !ready) {
            ready = true;
            onOpen(null);
            continue;
          }
          if (!value.startsWith('RX ') || value.length > 1400) {
            fail('Invalid bluetooth helper message');
            return;
          }
          const encoded = value.slice(3),
            bytes = Buffer.from(encoded, 'base64');
          if (
            !bytes.length ||
            bytes.length > maxCompanionFrameLength ||
            bytes.toString('base64') !== encoded
          ) {
            fail('Invalid bluetooth notification');
            return;
          }
          if (!stream.push(bytes)) process.stdout.pause();
        }
      });
    },
    async close() {
      if (!closing && child) {
        closing = true;
        const process = child;
        if (process.exitCode === null && !process.killed) {
          process.stdin.end('CLOSE\n');
          const timer = setTimeout(() => process.kill(), 1000);
          try {
            await exited;
          } finally {
            clearTimeout(timer);
          }
        }
      }
      await exited;
      stream.destroy();
    },
  };
}
export function openMeshcoreBluetooth(target: { address: string }, handlers: MeshcoreHandlers) {
  return scopedMeshcoreSession((signal) =>
    connectMeshcoreTransport(bluetoothTransport(target.address), handlers, signal),
  );
}
