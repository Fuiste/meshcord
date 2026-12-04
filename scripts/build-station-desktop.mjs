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
const version = '2.0.0-alpha.1';
const fromUnpacked = process.argv.includes('--from-unpacked');
if (fromUnpacked && !process.argv.includes('--win'))
  throw new Error('--from-unpacked requires --win');
if (!fromUnpacked) {
  await import('./build-station.mjs');
  await mkdir(root, { recursive: true });
  if (!process.argv.includes('--win') && !process.argv.includes('--dir')) {
    await cp(join(project, 'dist-electron', 'station'), join(root, 'dist-electron', 'station'), {
      recursive: true,
    });
  }
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify(
      {
        name: 'meshcord-station-preview',
        productName: 'meshcord station preview',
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
  const config = {
    appId: 'com.fuiste.meshcord.station.preview',
    productName: 'meshcord station preview',
    directories: {
      output: resolve(project, 'release', 'station-preview'),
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
      executableName: 'meshcord',
      icon: join(project, 'resources/icons/win/colorado-mesh.ico'),
    },
    nsis: {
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
    ...(fromUnpacked
      ? { prepackaged: join(project, 'release', 'station-preview', 'win-unpacked') }
      : {}),
  });
}
