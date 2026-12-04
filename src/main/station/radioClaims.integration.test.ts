import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { stationQuery } from './clientApi';

it('holds the endpoint and verified identity across profile processes and releases them on an owner crash', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-radio-claims-')),
    bin = join(root, 'bin');
  const a = await startMeshcoreRadio(),
    alias = await startMeshcoreRadio();
  const processes: ChildProcess[] = [];
  const exited = new Map<ChildProcess, Promise<unknown>>();
  async function launch(name: string) {
    const profile = join(root, name);
    const proc = spawn(process.execPath, [join(bin, 'meshcord.cjs'), 'serve', '--profile', name], {
      env: { ...process.env, MESHCORD_STATION_HOME: root },
      windowsHide: true,
      stdio: 'ignore',
    });
    processes.push(proc);
    exited.set(proc, once(proc, 'exit'));
    await vi.waitFor(
      async () => {
        expect(await stationQuery(profile, '/v1/snapshot')).toMatchObject({ api_version: 1 });
      },
      { timeout: 20000 },
    );
    const post = <T>(cmd: unknown) =>
      stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(cmd) });
    const add = async (port: number) =>
      (
        await post<{ device_id: string }>({
          kind: 'radio.add_tcp',
          command_id: String(port),
          host: '127.0.0.1',
          port,
        })
      ).device_id;
    return {
      proc,
      add,
      connect: (device_id: string, command_id: string) =>
        post<{ radio_id: string }>({ kind: 'radio.connect', device_id, command_id }),
    };
  }
  try {
    await build({
      entryPoints: {
        meshcord: 'src/main/station/cli.ts',
        'station-store-worker': 'src/main/station/storeWorkerEntry.ts',
      },
      outdir: bin,
      outExtension: { '.js': '.cjs' },
      platform: 'node',
      format: 'cjs',
      bundle: true,
      external: ['serialport'],
    });
    const first = await launch('one'),
      second = await launch('two');
    const owner = await first.connect(await first.add(a.port), 'first');
    const same = await second.add(a.port),
      other = await second.add(alias.port);
    const handshakes = () => a.commands.filter((code) => code === 1).length;
    const before = handshakes();
    await expect(second.connect(same, 'same-endpoint')).rejects.toMatchObject({ code: 'conflict' });
    expect(handshakes()).toBe(before);
    await expect(second.connect(other, 'same-identity')).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(alias.channelSends).toHaveLength(0);
    first.proc.kill();
    await exited.get(first.proc);
    expect(await second.connect(same, 'after-crash')).toMatchObject(owner);
  } finally {
    for (const proc of processes) {
      if (proc.exitCode === null && proc.signalCode === null) proc.kill();
      await exited.get(proc);
    }
    await Promise.all([a.close(), alias.close()]);
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 60000);
