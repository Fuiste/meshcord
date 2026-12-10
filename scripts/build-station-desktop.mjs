import { bundleNotices } from './stage-station-serial.mjs';
import { build as bundle } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as render } from 'vite';
import react from '@vitejs/plugin-react';

const project = dirname(dirname(fileURLToPath(import.meta.url)));
const root = join(project, 'dist-electron', 'standalone', 'app');
const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'));
const require = createRequire(import.meta.url);
const product = JSON.parse(await readFile(join(project, 'resources/station/product.json'), 'utf8'));
const { name, productName, appId, version } = product;
const fromUnpacked = process.argv.includes('--from-unpacked');
if (fromUnpacked && !process.argv.includes('--win'))
  throw new Error('--from-unpacked requires --win');
if (!fromUnpacked) {
  await import('./build-station.mjs');
  await mkdir(root, { recursive: true });
  // The unpackaged desktop launches the station and its isolated profile reader here.
  // The Windows package uses the separate resources/station runtime staged below.
  await cp(join(project, 'dist-electron', 'station'), join(root, 'dist-electron', 'station'), {
    recursive: true,
  });
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify(
      {
        name,
        productName,
        version,
        description: 'Meshcord desktop and local MeshCore station.',
        author: pkg.author,
        license: pkg.license,
        main: 'dist-electron/main/station.js',
      },
      null,
      2,
    ) + '\n',
  );
  const { metafile } = await bundle({
    metafile: true,
    entryPoints: {
      'main/station': 'src/main/station/desktopMain.ts',
      'preload/station': 'src/preload/station.ts',
    },
    outdir: join(root, 'dist-electron'),
    tsconfig: 'tsconfig.main.json',
    format: 'cjs',
    platform: 'node',
    target: 'node24',
    bundle: true,
    minify: true,
    external: ['electron', 'classic-level'],
  });
  await bundleNotices(join(root, 'dist-electron', 'main'), metafile);
  await render({
    configFile: false,
    root: join(project, 'src', 'renderer'),
    base: './',
    plugins: [react()],
    publicDir: false,
    resolve: { alias: { '@': join(project, 'src') } },
    build: {
      license: { fileName: 'THIRD-PARTY-NOTICES.md' },
      outDir: join(root, 'dist', 'renderer'),
      emptyOutDir: true,
      rollupOptions: { input: join(project, 'src', 'renderer', 'station.html') },
    },
  });
  await cp(
    join(project, 'src', 'renderer', 'public', 'meshcord-codec'),
    join(root, 'dist', 'renderer', 'meshcord-codec'),
    { recursive: true },
  );
}
if (process.argv.includes('--win') || process.argv.includes('--dir')) {
  const { build, Platform, Arch } = await import('electron-builder');
  const { stageStationRuntime } = await import('./stage-station-runtime.mjs');
  const station = fromUnpacked
    ? join(project, 'dist-electron', 'station-windows', 'x64')
    : await stageStationRuntime('x64', project);
  const unpack = process.argv.includes('--dir');
  const output = resolve(project, 'release', process.env.MESHCORD_PACKAGE_DIRECTORY ?? 'station');
  const config = {
    appId,
    productName,
    directories: {
      output,
      buildResources: join(project, 'resources'),
    },
    electronVersion: require('electron/package.json').version,
    files: ['dist/**/*', 'dist-electron/main/**/*', 'dist-electron/preload/**/*', 'package.json'],
    // All application modules are bundled. The native station adapter lives in extraResources.
    extraResources: [{ from: station, to: 'station' }],
    beforeBuild: () => Promise.resolve(false),
    asar: true,
    // The packager excludes node_modules from extraResources even with explicit globs.
    afterPack: async ({ appOutDir }) => {
      await cp(
        join(station, 'node_modules'),
        join(appOutDir, 'resources', 'station', 'node_modules'),
        { recursive: true },
      );
    },
    win: {
      executableName: 'meshcord-station',
      icon: join(project, 'resources/station/meshcord.ico'),
    },
    nsis: {
      // Keep the v2 preview's uninstall entry and installation directory on upgrade.
      guid: 'd2c7d544-c451-5e98-8594-5b19dbf59ede',
      artifactName: 'meshcord-${version}-win-${arch}-setup.${ext}',
      oneClick: false,
      perMachine: false,
      allowToChangeInstallationDirectory: true,
      include: join(project, 'resources/station/installer.nsh'),
    },
    publish: null,
  };
  await build({
    projectDir: root,
    targets: Platform.WINDOWS.createTarget(unpack ? 'dir' : 'nsis', Arch.x64),
    publish: 'never',
    config,
    ...(fromUnpacked ? { prepackaged: join(output, 'win-unpacked') } : {}),
  });
}
