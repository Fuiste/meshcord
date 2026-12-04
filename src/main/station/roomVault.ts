import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join, win32 } from 'node:path';

import { StationFailure } from './failure';
import { privateDirectory } from './localPermissions';

const key = /^[a-f0-9]{64}$/;
const script = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName System.Security',
  '$source = [Console]::OpenStandardInput()',
  '$buffer = [IO.MemoryStream]::new()',
  'try { $source.CopyTo($buffer); $inputBytes=$buffer.ToArray()',
  '$entropy=[Text.Encoding]::UTF8.GetBytes($env:MESHCORD_ROOM_CONTEXT)',
  '$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser',
  "if ($env:MESHCORD_ROOM_ACTION -eq 'seal') { $result=[Security.Cryptography.ProtectedData]::Protect($inputBytes,$entropy,$scope) }",
  'else { $result=[Security.Cryptography.ProtectedData]::Unprotect($inputBytes,$entropy,$scope) }',
  '$outputStream=[Console]::OpenStandardOutput(); $outputStream.Write($result,0,$result.Length); $outputStream.Flush()',
  '} finally { if($inputBytes){[Array]::Clear($inputBytes,0,$inputBytes.Length)}; if($result){[Array]::Clear($result,0,$result.Length)}; $buffer.Dispose() }',
].join('\n');
export async function protectUserSecret(action: 'seal' | 'open', context: string, value: Buffer) {
  const windows = process.env.SystemRoot;
  if (process.platform !== 'win32' || !windows || !win32.isAbsolute(windows))
    throw new StationFailure({
      code: 'unsupported',
      message: 'saved secrets require windows user encryption',
    });
  return new Promise<Buffer>((resolve, reject) => {
    const fail = () => {
      reject(
        new StationFailure({
          code: 'unavailable',
          message: 'windows could not protect or recover the saved secret',
        }),
      );
    };
    const child = execFile(
      win32.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
      {
        windowsHide: true,
        timeout: 10000,
        maxBuffer: 8192,
        encoding: 'buffer',
        env: { ...process.env, MESHCORD_ROOM_ACTION: action, MESHCORD_ROOM_CONTEXT: context },
      },
      (error, stdout) => {
        if (error) fail();
        else resolve(stdout);
      },
    );
    child.stdin?.once('error', fail);
    child.stdin?.end(value);
  });
}
export function roomVault(profileDirectory: string) {
  const root = join(profileDirectory, 'room-credentials');
  function address(radio: string, host: string) {
    if (!key.test(radio) || !key.test(host))
      throw new StationFailure({ code: 'invalid_input', message: 'invalid room identity' });
    const name = radio + '-' + host + '.dpapi';
    const context = createHash('sha256')
      .update(JSON.stringify(['meshcord-room-v1', basename(profileDirectory), radio, host]))
      .digest('hex');
    return { file: join(root, name), context };
  }
  async function list(radio: string) {
    if (!key.test(radio)) return [];
    const info = await lstat(root).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) return [];
    if (!info.isDirectory()) throw new Error('invalid room credential folder');
    const entries = await readdir(root, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && e.name.startsWith(radio + '-') && e.name.endsWith('.dpapi'))
      .map((e) => e.name.slice(65, -6))
      .filter((s) => key.test(s))
      .sort();
  }
  async function save(radio: string, host: string, password: Buffer) {
    const { file, context } = address(radio, host);
    const sealed = await protectUserSecret('seal', context, password);
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      await privateDirectory(root, true);
      await writeFile(temp, sealed, { flag: 'wx', mode: 0o600 });
      await rename(temp, file);
    } finally {
      sealed.fill(0);
      await rm(temp, { force: true });
    }
  }
  async function read(radio: string, host: string) {
    const { file, context } = address(radio, host);
    await privateDirectory(root, false);
    const info = await lstat(file);
    if (!info.isFile() || info.size < 1 || info.size > 8192)
      throw new Error('invalid saved room credential');
    const sealed = await readFile(file);
    try {
      const password = await protectUserSecret('open', context, sealed);
      if (password.length > 15 || password.includes(0)) {
        password.fill(0);
        throw new Error('invalid saved room password');
      }
      return password;
    } finally {
      sealed.fill(0);
    }
  }
  async function forget(radio: string, host: string) {
    const { file } = address(radio, host);
    if ((await list(radio)).includes(host)) {
      await privateDirectory(root, false);
      await rm(file, { force: true });
    }
  }
  return { list, save, read, forget };
}
export type RoomVault = ReturnType<typeof roomVault>;
