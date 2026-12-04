import { build } from 'esbuild';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const project = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const targets = ['darwin-x64+arm64', 'linux-x64', 'linux-arm64', 'win32-x64', 'win32-arm64'];

/** Standalone Node cannot load modules from Electron's app.asar. Stage just the serial
 * implementation and its N-API binaries where normal Node resolution will find them. */
export async function stageStationSerial(outdir) {
  const dest = resolve(outdir, 'node_modules', 'serialport');
  const packagePath = require.resolve('serialport/package.json');
  const manifest = JSON.parse(await readFile(packagePath, 'utf8'));
  const binding = dirname(
    createRequire(packagePath).resolve('@serialport/bindings-cpp/package.json'),
  );
  await mkdir(join(dest, 'dist'), { recursive: true });
  const { metafile } = await build({
    absWorkingDir: project,
    stdin: {
      contents: "exports.SerialPort = require('serialport').SerialPort;",
      resolveDir: project,
    },
    // The binding computes its prebuilds root as dirname(__filename)/..
    outfile: join(dest, 'dist', 'index.cjs'),
    platform: 'node',
    target: 'node24',
    format: 'cjs',
    bundle: true,
    minify: true,
    metafile: true,
    legalComments: 'eof',
  });
  await writeFile(
    join(dest, 'package.json'),
    JSON.stringify({
      name: manifest.name,
      version: manifest.version,
      license: manifest.license,
      main: './dist/index.cjs',
    }),
  );
  await Promise.all(
    targets.map((tuple) =>
      cp(join(binding, 'prebuilds', tuple), join(dest, 'prebuilds', tuple), { recursive: true }),
    ),
  );
  await bundleNotices(dest, metafile);
}

export async function bundleNotices(dest, metafile) {
  // Preserve every bundled package's license, including nested versions selected by pnpm.
  const packages = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const parts = input.replaceAll('\\', '/').split('/');
    const modules = parts.lastIndexOf('node_modules');
    if (modules < 0) continue;
    const scope = parts[modules + 1].startsWith('@');
    packages.add(parts.slice(0, modules + (scope ? 3 : 2)).join('/'));
  }
  const notices = [];
  for (const pkg of Array.from(packages).sort()) {
    const directory = join(project, pkg);
    const owner = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8'));
    const files = (await readdir(directory)).filter((name) =>
      ['license', 'licence', 'copying', 'notice'].includes(name.toLowerCase().split(/[.-]/, 1)[0]),
    );
    if (!files.length) throw new Error('Missing license for bundled ' + owner.name);
    for (const file of files) {
      notices.push(
        owner.name +
          ' ' +
          owner.version +
          '\n' +
          (await readFile(join(directory, file), 'utf8')).trim(),
      );
    }
  }
  await writeFile(join(dest, 'THIRD-PARTY-NOTICES.txt'), notices.join('\n\n') + '\n');
}
