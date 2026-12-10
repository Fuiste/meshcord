import { execFile } from 'node:child_process';
import { win32 } from 'node:path';

import { StationFailure } from './failure';
import { checkPrivateFile, privateDirectory } from './localPermissions';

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

export const windowsSecretStorage = {
  protect: protectUserSecret,
  privateDirectory,
  checkPrivateFile,
};
export type SecretStorage = typeof windowsSecretStorage;
