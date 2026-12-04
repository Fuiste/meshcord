import { build } from 'esbuild';

await build({
  entryPoints: {
    meshcord: 'src/main/station/cli.ts',
    'station-store-worker': 'src/main/station/storeWorkerEntry.ts',
  },
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  bundle: true,
  minify: true,
  outdir: 'dist-electron/station',
  outExtension: { '.js': '.cjs' },
  external: ['serialport'],
});
