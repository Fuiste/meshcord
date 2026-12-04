import { stageStationBle } from './stage-station-ble.mjs';
import { stageStationLevel } from './stage-station-level.mjs';
import { build } from 'esbuild';
import { bundleNotices, stageStationSerial } from './stage-station-serial.mjs';

const { metafile } = await build({
  metafile: true,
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
  external: ['serialport', 'classic-level'],
});
await Promise.all([
  bundleNotices(stationOutput, metafile),
  stageStationSerial('dist-electron/station'),
  stageStationLevel('dist-electron/station'),
]);

await stageStationBle('dist-electron/station');
