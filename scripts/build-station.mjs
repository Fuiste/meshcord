import { stageStationBle } from './stage-station-ble.mjs';
import { stageStationLevel } from './stage-station-level.mjs';
import { build } from 'esbuild';
import { bundleNotices, stageStationSerial } from './stage-station-serial.mjs';

const stationOutput = 'dist-electron/station';
const { metafile } = await build({
  metafile: true,
  entryPoints: {
    meshcord: 'src/main/station/cli.ts',
    'station-store-worker': 'src/main/station/storeWorkerEntry.ts',
    'station-profile-worker': 'src/main/station/profileTransferWorker.ts',
  },
  platform: 'node',
  target: 'node24',
  format: 'cjs',
  bundle: true,
  minify: true,
  outdir: stationOutput,
  outExtension: { '.js': '.cjs' },
  external: ['serialport', 'classic-level'],
});
await Promise.all([
  bundleNotices(stationOutput, metafile),
  stageStationSerial(stationOutput),
  stageStationLevel(stationOutput),
]);

await stageStationBle(stationOutput);
