import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { lstat, mkdir, open } from 'node:fs/promises';
import { dirname, win32 } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Windows ignores POSIX mode bits. Create the private directory with its final DACL
// in one operation, and apply the pipe DACL before publishing its discovery record.
const ownerCheck = [
  "$ErrorActionPreference = 'Stop'",
  '$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User',
  'function Confirm-OwnerOnly($acl) {',
  '  $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier])',
  '  $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))',
  "  if ($owner -ne $sid -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or $rules[0].AccessControlType -ne 'Allow') { throw 'current-user-only ACL required' }",
  '}',
].join('\n');

const windowsPermissions = [
  ownerCheck,
  'function Confirm-PlainParents($dir) {',
  "  if ($env:MESHCORD_ACL_ANCESTORS -ne 'plain') { return }",
  '  while ($null -ne $dir) {',
  '    try {',
  '      $attrs = [IO.File]::GetAttributes($dir.FullName)',
  "      if (!($attrs -band [IO.FileAttributes]::Directory) -or ($attrs -band [IO.FileAttributes]::ReparsePoint)) { throw 'linked export directory' }",
  '    } catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] {',
  '      # New private export directories may have missing components.',
  '    }',
  '    $dir = $dir.Parent',
  '  }',
  '}',
  "if ($env:MESHCORD_ACL_KIND -eq 'pipe') {",
  '  $rights = [IO.Pipes.PipeAccessRights]::ReadWrite -bor [IO.Pipes.PipeAccessRights]::ChangePermissions -bor [IO.Pipes.PipeAccessRights]::ReadPermissions -bor [IO.Pipes.PipeAccessRights]::TakeOwnership',
  "  $p = [IO.Pipes.NamedPipeClientStream]::new('.', $env:MESHCORD_ACL_TARGET, $rights, [IO.Pipes.PipeOptions]::Asynchronous, [Security.Principal.TokenImpersonationLevel]::Identification, [IO.HandleInheritability]::None)",
  '  try {',
  '    $p.Connect(3000)',
  '    $acl = [IO.Pipes.PipeSecurity]::new()',
  '    $acl.SetOwner($sid)',
  '    $acl.SetAccessRuleProtection($true, $false)',
  '    $acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new($sid, [IO.Pipes.PipeAccessRights]::FullControl, [Security.AccessControl.AccessControlType]::Allow))',
  '    $p.SetAccessControl($acl)',
  '    Confirm-OwnerOnly ($p.GetAccessControl())',
  '  } finally { $p.Dispose() }',
  "} elseif ($env:MESHCORD_ACL_KIND -eq 'file') {",
  '  $record = [IO.FileInfo]::new($env:MESHCORD_ACL_TARGET)',
  '  Confirm-PlainParents $record.Directory',
  "  if (!$record.Exists -or ($record.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'private file required' }",
  '  Confirm-OwnerOnly ($record.GetAccessControl())',
  '} else {',
  '  $dir = [IO.DirectoryInfo]::new($env:MESHCORD_ACL_TARGET)',
  '  Confirm-PlainParents $dir',
  "  if ($env:MESHCORD_ACL_KIND -eq 'create' -and !$dir.Exists) {",
  '    $acl = [Security.AccessControl.DirectorySecurity]::new()',
  '    $acl.SetOwner($sid)',
  '    $acl.SetAccessRuleProtection($true, $false)',
  "    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'))",
  '    $dir.Create($acl)',
  '    $dir.Refresh()',
  '  }',
  "  if (!$dir.Exists -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'private directory required' }",
  '  Confirm-OwnerOnly ($dir.GetAccessControl())',
  '}',
].join('\n');

// ReOpenFile binds the ACL update to the exact create-new handle. A path reopened
// after a rename could give our user's permissions to an unrelated file.
const secureCreatedFile = [
  ownerCheck,
  "Add-Type -TypeDefinition @'",
  'using System;',
  'using System.Runtime.InteropServices;',
  'using Microsoft.Win32.SafeHandles;',
  'public static class MeshcordFile {',
  '  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr GetStdHandle(int which);',
  '  [DllImport("kernel32.dll", SetLastError=true)] public static extern SafeFileHandle ReOpenFile(IntPtr file, uint access, uint sharing, uint flags);',
  '}',
  "'@",
  '$access = [Security.AccessControl.FileSystemRights]::ReadPermissions -bor [Security.AccessControl.FileSystemRights]::ChangePermissions -bor [Security.AccessControl.FileSystemRights]::TakeOwnership',
  '$sharing = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete',
  '$file = [MeshcordFile]::ReOpenFile([MeshcordFile]::GetStdHandle(-10), $access, $sharing, 0)',
  'if ($file.IsInvalid) { throw [ComponentModel.Win32Exception]::new([Runtime.InteropServices.Marshal]::GetLastWin32Error()) }',
  'try {',
  '  $stream = [IO.FileStream]::new($file, [IO.FileAccess]::Write)',
  '  try {',
  '    $acl = [Security.AccessControl.FileSecurity]::new()',
  '    $acl.SetOwner($sid)',
  '    $acl.SetAccessRuleProtection($true, $false)',
  "    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))",
  '    $stream.SetAccessControl($acl)',
  '    Confirm-OwnerOnly ($stream.GetAccessControl())',
  '  } finally { $stream.Dispose() }',
  '} finally { $file.Dispose() }',
].join('\n');

type Ancestors = 'plain' | 'default';

function powershell() {
  const windows = process.env.SystemRoot;
  if (!windows || !win32.isAbsolute(windows))
    throw new Error('Windows system directory unavailable');
  return win32.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

async function checkWindowsPermissions(
  kind: 'create' | 'inspect' | 'pipe' | 'file',
  target: string,
  ancestors: Ancestors = 'default',
) {
  await execFileAsync(
    powershell(),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsPermissions],
    {
      env: {
        ...process.env,
        MESHCORD_ACL_KIND: kind,
        MESHCORD_ACL_TARGET: target,
        MESHCORD_ACL_ANCESTORS: ancestors,
      },
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 32 * 1024,
    },
  );
}

/** The caller owns the returned handle. An existing file is always rejected. */
export async function openPrivateFile(path: string) {
  const handle = await open(path, 'wx', 0o600);
  try {
    if (process.platform === 'win32') {
      const child = spawn(
        powershell(),
        ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', secureCreatedFile],
        {
          stdio: [handle.fd, 'ignore', 'ignore'],
          timeout: 10000,
          windowsHide: true,
        },
      );
      await once(child, 'close');
      if (child.exitCode !== 0) throw new Error('Could not secure the newly created private file');
    }
    return handle;
  } catch (cause) {
    await handle.close();
    throw cause;
  }
}

async function checkPlainParents(directory: string) {
  for (let current = directory; ; current = dirname(current)) {
    const entry = await lstat(current).catch((cause: unknown) => {
      if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return null;
      throw cause;
    });
    if (entry && !entry.isDirectory()) throw new Error('linked export directory');
    if (current === dirname(current)) return;
  }
}

export async function privateDirectory(
  directory: string,
  create: boolean,
  ancestors: Ancestors = 'default',
): Promise<void> {
  if (process.platform === 'win32') {
    await checkWindowsPermissions(create ? 'create' : 'inspect', directory, ancestors);
    return;
  }
  if (ancestors === 'plain') await checkPlainParents(directory);
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error('Station directory must be owned and accessible only by the current user');
  }
}

export function restrictWindowsPipe(pipeName: string): Promise<void> {
  return checkWindowsPermissions('pipe', pipeName);
}

export async function checkPrivateFile(
  path: string,
  ancestors: Ancestors = 'default',
): Promise<void> {
  if (process.platform === 'win32') {
    await checkWindowsPermissions('file', path, ancestors);
    return;
  }
  if (ancestors === 'plain') await checkPlainParents(dirname(path));
  const info = await lstat(path);
  if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error('Station discovery file must be owned and accessible only by the current user');
  }
}
