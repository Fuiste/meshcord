import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Effect } from 'effect';
import { build } from 'esbuild';
import type * as serialLibrary from 'serialport';
import { SerialPortMock } from 'serialport';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { stationQuery } from './clientApi';
import { planCli } from './cliPlan';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';
import {
  connectMeshcoreSerial,
  listMeshcoreSerialPorts,
  openMeshcoreSerial,
} from './meshcoreSerial';

const state = vi.hoisted(() => ({ writes: [] as Buffer[], opens: 0 }));
vi.mock('serialport', async (importActual) => {
  const module = await importActual<typeof serialLibrary>();
  class RadioPort extends module.SerialPortMock {
    constructor(options: ConstructorParameters<typeof module.SerialPortMock>[0]) {
      super(options);
      this.once('open', () => {
        state.opens++;
        const binding = this.port;
        if (!binding) throw new Error('Mock port was not open');
        const write = binding.write.bind(binding);
        binding.write = async (command: Buffer) => {
          await write(command);
          state.writes.push(command);
          const frame = (body: Buffer) =>
            Buffer.concat([Buffer.from([0x3e, body.length, 0]), body]);
          const opcode = command[3];
          const self = Buffer.alloc(64);
          self[0] = 5;
          self[4] = 77;
          self.write('Tester', 58);
          if (opcode === 1) binding.emitData(frame(self));
          else if (opcode === 4)
            binding.emitData(
              Buffer.concat([
                frame(Buffer.from([2, 0, 0, 0, 0])),
                frame(Buffer.from([4, 0, 0, 0, 0])),
              ]),
            );
          else if (opcode === 22) binding.emitData(frame(Buffer.from([13, 14, 100, 1])));
          else if (opcode === 31)
            binding.emitData(
              frame(
                Buffer.concat([Buffer.from([18, 0, 65]), Buffer.alloc(31), Buffer.alloc(16, 1)]),
              ),
            );
          else if (opcode === 10) binding.emitData(frame(Buffer.from([10])));
          else if (opcode === 3) binding.emitData(frame(Buffer.from([0])));
        };
      });
    }
  }
  return { ...module, SerialPort: RadioPort };
});

const path = 'MOCK-MESH-RADIO';
const handlers = { onMessage: vi.fn(), onDisconnect: vi.fn() };

beforeEach(() => {
  state.writes.length = 0;
  state.opens = 0;
  SerialPortMock.binding.reset();
  SerialPortMock.binding.createPort(path, {
    manufacturer: 'Fixture',
    vendorId: '0403',
    productId: '6001',
    maxReadSize: 2,
    readyData: Buffer.from('ROM >bad boot\r\n'),
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('native serial binding', () => {
  it('registers and connects the selected USB port through the CLI plans and station HTTP API', async () => {
    const root = await mkdtemp(join(tmpdir(), 'meshcord-usb-api-'));
    const profile = join(root, 'station');
    const worker = join(root, 'worker.cjs');
    let station: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
    try {
      await build({
        entryPoints: ['src/main/station/storeWorkerEntry.ts'],
        outfile: worker,
        bundle: true,
        platform: 'node',
        format: 'cjs',
      });
      station = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
      const ports = planCli(['radio', 'ports'], () => 'list');
      if (ports.action !== 'query') throw new Error('expected ports query');
      await expect(stationQuery(profile, ports.path)).resolves.toMatchObject({ ports: [{ path }] });
      const command = async <A>(args: string[], id: string) => {
        const plan = planCli(args, () => id);
        if (plan.action !== 'mutate') throw new Error('expected command');
        return stationQuery<A>(profile, '/v1/commands', {
          method: 'POST',
          body: JSON.stringify(plan.command('')),
        });
      };
      const device = await command<{ device_id: string }>(
        ['radio', 'add-serial', path],
        'register',
      );
      expect(device).toMatchObject({ transport: 'serial', path });
      await expect(command(['radio', 'add-serial', path], 'register')).resolves.toEqual(device);
      const result = await command<{ radio_id: string }>(
        ['radio', 'connect', device.device_id],
        'connect',
      );
      expect(result.radio_id).toBe('4d' + '00'.repeat(31));
      await expect(stationQuery(profile, '/v1/radios')).resolves.toMatchObject({
        radios: [{ transport: 'serial', radio_id: result.radio_id }],
      });
    } finally {
      await station?.close();
      await rm(root, { recursive: true, force: true });
    }
  }, 15_000);
  it('enumerates a mock port, verifies the whole identity and handshakes at 115200 before sending', async () => {
    expect(await listMeshcoreSerialPorts()).toMatchObject([
      { path, manufacturer: 'Fixture', vendorId: '0403', productId: '6001' },
    ]);
    expect(state.opens).toBe(0);
    const opened = vi.spyOn(SerialPortMock.binding, 'open');
    const session = await connectMeshcoreSerial({ path }, handlers);
    try {
      expect(session.radioId).toBe('4d' + '00'.repeat(31));
      expect(opened).toHaveBeenCalledWith(
        expect.objectContaining({ path, baudRate: 115200, lock: true }),
      );
      const channel = session.channels[0];
      await session.sendChannel(0, channel.fingerprint, 'hello', 123);
      const sent = state.writes.at(-1);
      expect(sent?.subarray(0, 6)).toEqual(Buffer.from([60, 12, 0, 3, 0, 0]));
      expect(sent?.subarray(10).toString()).toBe('hello');
    } finally {
      await session.close();
    }
    // Scoped release relinquishes the exclusive OS lock before the next connection.
    await Effect.runPromise(Effect.scoped(openMeshcoreSerial({ path }, handlers)));
    expect(state.opens).toBe(2);
    expect(handlers.onDisconnect).not.toHaveBeenCalled();
  });

  it('refuses paths that were not returned by this host and skips opening when cancelled', async () => {
    await expect(connectMeshcoreSerial({ path: 'unlisted' }, handlers)).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(
      connectMeshcoreSerial({ path }, handlers, AbortSignal.abort()),
    ).rejects.toMatchObject({ code: 'disconnected' });
    expect(state.opens).toBe(0);
  });

  it('releases an exclusive handle if a native open finally succeeds after cancellation', async () => {
    const native = SerialPortMock.binding.open.bind(SerialPortMock.binding);
    let resume: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      resume = resolve;
    });
    const delayed = vi
      .spyOn(SerialPortMock.binding, 'open')
      .mockImplementationOnce(async (opts: Parameters<typeof native>[0]) => {
        await gate;
        return native(opts);
      });
    const cancel = new AbortController();
    const first = connectMeshcoreSerial({ path }, handlers, cancel.signal);
    const finished = expect(first).rejects.toMatchObject({ code: 'disconnected' });
    try {
      await vi.waitFor(() => {
        expect(delayed).toHaveBeenCalledOnce();
      });
      cancel.abort();
    } finally {
      resume();
    }
    await finished;
    await Effect.runPromise(Effect.scoped(openMeshcoreSerial({ path }, handlers)));
    expect(state.opens).toBe(2);
  });
});
