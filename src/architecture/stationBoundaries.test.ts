// @vitest-environment node
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

async function dependencies(entryPoints: string[], platform: 'node' | 'browser') {
  const { metafile } = await build({
    entryPoints,
    platform,
    packages: 'external',
    bundle: true,
    metafile: true,
    outdir: 'dist',
    write: false,
    loader: { '.css': 'empty', '.geojson': 'text' },
    logLevel: 'silent',
  });
  const source = Object.keys(metafile.inputs).map((name) => name.replaceAll('\\', '/'));
  const packages = Object.values(metafile.outputs).flatMap((output) =>
    output.imports.filter((item) => item.external).map((item) => item.path),
  );
  const sqliteOwners = Object.entries(metafile.inputs)
    .filter(([, input]) => input.imports.some((item) => item.path === 'node:sqlite'))
    .map(([name]) => name.replaceAll('\\', '/'));
  return { source, packages, sqliteOwners };
}

describe('standalone station entry points', () => {
  const inheritedSdk = /^(?:@liamcottle\/meshcore\.js|@meshtastic\/|@jsr\/meshtastic)/;
  it('loads the shared protocol and projection without a host or native runtime', async () => {
    const { source, packages } = await dependencies(
      [
        'src/shared/stationProtocol.ts',
        'src/shared/stationIntent.ts',
        'src/shared/stationNodeEndpoints.ts',
        'src/shared/stationProjection.ts',
      ],
      'browser',
    );
    expect(source.every((path) => path.startsWith('src/shared/'))).toBe(true);
    expect(packages.every((name) => name === 'effect')).toBe(true);
  });
  it('keeps native device discovery and handles out of the station service', async () => {
    const { source } = await dependencies(['src/main/station/service.ts'], 'node');
    expect(source).not.toContain('src/main/station/meshcoreBluetooth.ts');
    expect(source).not.toContain('src/main/station/meshcoreSerial.ts');
    expect(source).not.toContain('src/main/station/windowsBluetoothProvider.ts');
  });

  it('runs the cli and database worker headlessly with the native station protocol', async () => {
    const { source, packages } = await dependencies(
      ['src/main/station/cli.ts', 'src/main/station/storeWorkerEntry.ts'],
      'node',
    );
    // Reading the old profile layout is part of one-way migration.
    const permitted =
      /^(?:src\/shared\/|src\/main\/station\/|src\/main\/meshcordProfileStorage\.ts$)/;
    expect(source.filter((name) => !permitted.test(name))).toEqual([]);
    expect(packages.filter((name) => name === 'electron' || inheritedSdk.test(name))).toEqual([]);
  });

  it('keeps radio ownership and the station database out of the electron client', async () => {
    const { source, packages, sqliteOwners } = await dependencies(
      ['src/main/station/desktopMain.ts', 'src/preload/station.ts'],
      'node',
    );
    expect(
      source.filter((name) =>
        /^src\/renderer\/|^src\/main\/(?:main|index)\.ts$|^src\/main\/station\/(?:host|radios|storeWorkerEntry|meshcoreSession)\.ts$/.test(
          name,
        ),
      ),
    ).toEqual([]);
    // Map tiles are read from the operator's local, read-only mbtiles asset.
    expect(sqliteOwners.filter((name) => name !== 'src/main/station/mapPack.ts')).toEqual([]);
    expect(packages.filter((name) => name === 'serialport' || inheritedSdk.test(name))).toEqual([]);
  });

  it('keeps the desktop renderer in the new workspace and browser-safe shared libraries', async () => {
    const { source, packages } = await dependencies(['src/renderer/station/main.tsx'], 'browser');
    const permitted = /^(?:src\/renderer\/(?:station\/|lib\/)|src\/shared\/)/;
    expect(source.filter((name) => !permitted.test(name))).toEqual([]);
    expect(
      packages.filter(
        (name) => /^node:|^electron$|^serialport$/.test(name) || inheritedSdk.test(name),
      ),
    ).toEqual([]);
  });
});
