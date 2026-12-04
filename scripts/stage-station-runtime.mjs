import { createHash } from 'node:crypto';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import JSZip from 'jszip';

const project = fileURLToPath(new URL('../', import.meta.url));
const version = '24.23.0';
// nodejs.org/dist/v24.23.0/SHASUMS256.txt
const archives = {
  x64: '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772',
  arm64: 'aae1d7736df4a9ba8d29aa4e15690b067f3444d19c1988ffddc9edfa7e9fc348',
};
export async function stageStationRuntime(arch, root = project) {
  if (!Object.hasOwn(archives, arch)) throw new Error('unsupported windows node architecture');
  const name = 'node-v' + version + '-win-' + arch;
  const expected = archives[arch];
  const cache = resolve(root, 'dist-electron', 'runtime-cache');
  const dest = resolve(root, 'dist-electron', 'station-windows', arch);
  await mkdir(cache, { recursive: true });
  await mkdir(dest, { recursive: true });
  const filename = join(cache, name + '.zip');
  let bytes;
  try {
    bytes = await readFile(filename);
  } catch (cause) {
    if (cause.code !== 'ENOENT') throw cause;
  }
  const hash = (data) => createHash('sha256').update(data).digest('hex');
  if (!bytes || hash(bytes) !== expected) {
    const url = 'https://nodejs.org/dist/v' + version + '/' + name + '.zip';
    const response = await fetch(url, { signal: AbortSignal.timeout(120_000), redirect: 'error' });
    if (!response.ok) throw new Error('could not fetch official node runtime: ' + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
    if (hash(bytes) !== expected) throw new Error('node runtime archive checksum mismatch');
    await writeFile(filename, bytes);
  }
  const archive = await JSZip.loadAsync(bytes);
  for (const [original, target] of [
    ['node.exe', 'node.exe'],
    ['LICENSE', 'NODE-LICENSE.txt'],
  ]) {
    const entry = archive.file(name + '/' + original);
    if (!entry) throw new Error('missing file in verified node archive: ' + original);
    await writeFile(join(dest, target), await entry.async('nodebuffer'));
  }
  await cp(join(root, 'dist-electron', 'station'), dest, { recursive: true });
  await cp(join(root, 'resources', 'station', 'meshcord.cmd'), join(dest, 'meshcord.cmd'));
  await cp(join(root, 'resources', 'station', 'terminal.cmd'), join(dest, 'terminal.cmd'));
  await cp(join(root, 'LICENSE'), join(dest, 'MESHCORD-LICENSE.txt'));
  await cp(join(root, 'docs', 'third-party-licenses.md'), join(dest, 'THIRD-PARTY-LICENSES.md'));
  return dest;
}
