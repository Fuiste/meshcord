import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { build } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { type AdvertImportMode, makeSignedAdvert } from '../../../e2e/fixtures/signed-advert';
import { stationQuery } from './clientApi';
import { openStationApplication } from './http';
import { acquireLocalStation } from './localServer';

it('saves a heard contact only from verified radio-specific evidence and confirmed companion readback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'meshcord-heard-fixture-'));
  const profile = join(root, 'profile'),
    worker = join(root, 'db.cjs');
  const radio = await startMeshcoreRadio();
  let station: Awaited<ReturnType<typeof acquireLocalStation>> | undefined;
  const post = <T>(command: unknown) =>
    stationQuery<T>(profile, '/v1/commands', { method: 'POST', body: JSON.stringify(command) });
  try {
    await build({
      entryPoints: ['src/main/station/storeWorkerEntry.ts'],
      outfile: worker,
      bundle: true,
      platform: 'node',
      format: 'cjs',
    });
    station = await acquireLocalStation(profile, () => openStationApplication(profile, worker));
    const device = await post<{ device_id: string }>({
      kind: 'radio.add_tcp',
      command_id: 'heard-device',
      host: '127.0.0.1',
      port: radio.port,
    });
    const { radio_id } = await post<{ radio_id: string }>({
      kind: 'radio.connect',
      command_id: 'heard-connect',
      device_id: device.device_id,
    });
    const directory = (inventory: 'radio' | 'heard', key: string) =>
      stationQuery(
        profile,
        '/v1/contacts?radio=' + radio_id + '&inventory=' + inventory + '&search=' + key,
      );
    const save = (key: string, id: string) =>
      post({ kind: 'contacts.save_advert', command_id: 'save-' + id, radio_id, peer_key: key });
    async function hear(name: string, mode: AdvertImportMode) {
      const advert = makeSignedAdvert(name);
      radio.registerSignedAdvert(advert, mode);
      radio.pushRxLog(advert.packet);
      await vi.waitFor(
        async () => {
          expect(await directory('heard', advert.key)).toMatchObject({
            contacts: [{ public_key: advert.key, active: false, saveable_advert: true }],
          });
        },
        { timeout: 3000 },
      );
      return advert;
    }
    const manual = await hear('north fixture', 'manual');
    expect(radio.advertImports).toHaveLength(0);
    expect(radio.advertSaves).toHaveLength(0);
    const before = radio.commands.length;
    const saved = await save(manual.key, 'manual');
    expect(saved).toMatchObject({ radio_id, peer_key: manual.key, saved: true });
    expect(radio.advertImports).toEqual([Buffer.concat([Buffer.from([18]), manual.packet])]);
    expect(radio.advertSaves).toHaveLength(1);
    expect(radio.advertSaves[0]).toEqual(Buffer.concat([Buffer.from([9]), manual.row.subarray(1)]));
    const frames = radio.commands
      .slice(before)
      .filter((code) => code === 9 || code === 18 || code === 30);
    expect(frames[0]).toBe(30);
    expect(frames.indexOf(18)).toBeLessThan(frames.indexOf(9));
    expect(frames.slice(frames.indexOf(9) + 1)).toContain(30);
    expect(await directory('radio', manual.key)).toMatchObject({
      contacts: [
        {
          public_key: manual.key,
          active: true,
          name: manual.name,
          latitude: 1.25,
          longitude: -2.5,
        },
      ],
    });
    expect(await save(manual.key, 'manual')).toEqual(saved);
    expect(await save(manual.key, 'manual-again')).toEqual(saved);
    expect(radio.advertSaves).toHaveLength(1);
    expect(radio.advertImports).toHaveLength(1);

    const auto = await hear('auto fixture', 'auto');
    expect(await save(auto.key, 'automatic')).toMatchObject({ peer_key: auto.key, saved: true });
    expect(radio.advertImports).toHaveLength(2);
    expect(radio.advertSaves).toHaveLength(1);
    expect(await directory('radio', auto.key)).toMatchObject({
      contacts: [{ public_key: auto.key, active: true }],
    });

    const tampered = makeSignedAdvert('altered fixture');
    radio.registerSignedAdvert(tampered, 'manual');
    const altered = Buffer.from(tampered.packet);
    altered[altered.length - 1] ^= 1;
    radio.pushRxLog(altered);
    const denied = await hear('denied fixture', 'denied');
    expect(await directory('heard', tampered.key)).toMatchObject({ contacts: [] });
    await expect(save(tampered.key, 'altered')).rejects.toThrow();
    expect(radio.advertImports).toHaveLength(2);
    await expect(save(denied.key, 'denied')).rejects.toThrow();
    expect(radio.advertImports).toHaveLength(3);
    expect(radio.advertSaves).toHaveLength(1);
    expect(await directory('radio', denied.key)).toMatchObject({ contacts: [] });

    const withheld = await hear('no record fixture', 'no-push');
    await expect(save(withheld.key, 'without-record')).rejects.toThrow();
    expect(radio.advertSaves).toHaveLength(1);
    const stale = await hear('old record fixture', 'manual');
    const staleRow = Buffer.from(stale.row);
    staleRow.writeUInt32LE(staleRow.readUInt32LE(132) - 60, 132);
    radio.registerSignedAdvert({ ...stale, row: staleRow }, 'manual');
    await expect(save(stale.key, 'old-record')).rejects.toThrow();
    expect(radio.advertSaves).toHaveLength(1);
    expect(await directory('radio', stale.key)).toMatchObject({ contacts: [] });
    const unconfirmed = await hear('unconfirmed fixture', 'missing-readback');
    await expect(save(unconfirmed.key, 'unconfirmed')).rejects.toThrow();
    expect(radio.advertSaves).toHaveLength(2);
    expect(await directory('radio', unconfirmed.key)).toMatchObject({ contacts: [] });

    // Two starter rooms and the two confirmed contacts occupy all four slots.
    const full = await hear('full fixture', 'auto');
    radio.setContactCapacity(4);
    const importedBeforeFull = radio.advertImports.length;
    await expect(save(full.key, 'full')).rejects.toThrow();
    expect(radio.advertImports).toHaveLength(importedBeforeFull);
    expect(radio.advertSaves).toHaveLength(2);
    expect(await directory('radio', full.key)).toMatchObject({ contacts: [] });
  } finally {
    await station?.close();
    await radio.close();
    await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
  }
}, 35000);
