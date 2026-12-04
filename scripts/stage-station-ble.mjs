import { execFile } from 'node:child_process';
import { mkdir, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const compile = promisify(execFile);

/** Build against Windows SDK metadata and the inbox .NET Framework compiler. */
export async function stageStationBle(outdir) {
  if (process.platform !== 'win32') return;
  const windows = process.env.SystemRoot;
  if (!windows) throw new Error('Missing Windows SystemRoot');
  const framework = join(windows, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const metadata = join(
    process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    'Windows Kits',
    '10',
    'UnionMetadata',
  );
  const sdk = (await readdir(metadata))
    .filter((name) => /^10\.0\.\d+\.\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
  if (!sdk) throw new Error('Building the station BLE helper requires the Windows 10 or 11 SDK');
  const target = join(resolve(outdir), 'meshcord-ble.exe');
  await mkdir(resolve(outdir), { recursive: true });
  const frameworkRefs = [
    'System.Runtime',
    'System.Runtime.InteropServices.WindowsRuntime',
    'System.Runtime.WindowsRuntime',
    'System.Web.Extensions',
  ];
  const args = [
    '/nologo',
    '/target:exe',
    '/platform:x64',
    '/optimize+',
    '/out:' + target,
    ...frameworkRefs.map((ref) => '/reference:' + join(framework, ref + '.dll')),
    '/reference:' + join(metadata, sdk, 'Windows.winmd'),
    fileURLToPath(new URL('../native/station-ble/StationBle.cs', import.meta.url)),
  ];
  try {
    await compile(join(framework, 'csc.exe'), args, { windowsHide: true });
  } catch (cause) {
    throw new Error('Station BLE compilation failed: ' + String(cause.stdout || cause.message), {
      cause,
    });
  }
  const version = await compile(target, ['version'], { windowsHide: true, timeout: 5000 });
  if (version.stdout.trim() !== 'meshcord-ble 1') throw new Error('Invalid station BLE helper');
  return target;
}
