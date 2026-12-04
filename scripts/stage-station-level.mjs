import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { bundleNotices } from './stage-station-serial.mjs';

// The companion's original Chromium profile uses LevelDB. Load this binding only during preview.
export async function stageStationLevel(outdir) {
  const project = dirname(dirname(fileURLToPath(import.meta.url)));
  const pkg = dirname(createRequire(import.meta.url).resolve('classic-level/package.json'));
  const dest = join(outdir, 'node_modules', 'classic-level');
  await mkdir(dest, { recursive: true });
  const { metafile } = await build({
    absWorkingDir: project,
    stdin: {
      contents: "exports.ClassicLevel=require('classic-level').ClassicLevel;",
      resolveDir: project,
    },
    outfile: join(dest, 'index.cjs'),
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    bundle: true,
    minify: true,
    metafile: true,
    legalComments: 'eof',
  });
  const { name, version, license } = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'));
  await writeFile(
    join(dest, 'package.json'),
    JSON.stringify({ name, version, license, main: './index.cjs' }),
  );
  await Promise.all(
    ['darwin-x64+arm64', 'linux-x64', 'linux-arm64', 'win32-x64'].map((tuple) =>
      cp(join(pkg, 'prebuilds', tuple), join(dest, 'prebuilds', tuple), { recursive: true }),
    ),
  );
  await bundleNotices(dest, metafile);
}
