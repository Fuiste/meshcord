import { execFile } from 'node:child_process';
import { lstat, mkdir } from 'node:fs/promises';
import { win32 } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Windows ignores POSIX mode bits. Create the private directory with its final DACL
// in one operation, and apply the pipe DACL before publishing its discovery record.
const windowsPermissions = [
  "$ErrorActionPreference = 'Stop'",
  '$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User',
  'function Confirm-OwnerOnly($acl) {',
  '  $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier])',
  '  $rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))',
  "  if ($owner -ne $sid -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or $rules[0].AccessControlType -ne 'Allow') { throw 'current-user-only ACL required' }",
  '}',
  "if ($env:MESHCORD_ACL_KIND -eq 'pipe') {",
  '  $rights = [IO.Pipes.PipeAccessRights]::ReadWrite -bor [IO.Pipes.PipeAccessRights]::ChangePermissions -bor [IO.Pipes.PipeAccessRights]::ReadPermissions',
  "  $p = [IO.Pipes.NamedPipeClientStream]::new('.', $env:MESHCORD_ACL_TARGET, $rights, [IO.Pipes.PipeOptions]::Asynchronous, [Security.Principal.TokenImpersonationLevel]::Identification, [IO.HandleInheritability]::None)",
  '  try {',
  '    $p.Connect(3000)',
  '    $acl = [IO.Pipes.PipeSecurity]::new()',
  '    $acl.SetAccessRuleProtection($true, $false)',
  '    $acl.AddAccessRule([IO.Pipes.PipeAccessRule]::new($sid, [IO.Pipes.PipeAccessRights]::FullControl, [Security.AccessControl.AccessControlType]::Allow))',
  '    $p.SetAccessControl($acl)',
  '    Confirm-OwnerOnly ($p.GetAccessControl())',
  '  } finally { $p.Dispose() }',
  "} elseif ($env:MESHCORD_ACL_KIND -eq 'file') {",
  '  $record = [IO.FileInfo]::new($env:MESHCORD_ACL_TARGET)',
  "  if (!$record.Exists -or ($record.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'private file required' }",
  '  Confirm-OwnerOnly ($record.GetAccessControl())',
  '} else {',
  '  $dir = [IO.DirectoryInfo]::new($env:MESHCORD_ACL_TARGET)',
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

async function checkWindowsPermissions(
  kind: 'create' | 'inspect' | 'pipe' | 'file',
  target: string,
) {
  const windows = process.env.SystemRoot;
  if (!windows || !win32.isAbsolute(windows))
    throw new Error('Windows system directory unavailable');
  await execFileAsync(
    win32.join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', windowsPermissions],
    {
      env: { ...process.env, MESHCORD_ACL_KIND: kind, MESHCORD_ACL_TARGET: target },
      windowsHide: true,
      timeout: 10000,
      maxBuffer: 32 * 1024,
    },
  );
}

export async function privateDirectory(directory: string, create: boolean): Promise<void> {
  if (process.platform === 'win32') {
    await checkWindowsPermissions(create ? 'create' : 'inspect', directory);
    return;
  }
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error('Station directory must be owned and accessible only by the current user');
  }
}

export function restrictWindowsPipe(pipeName: string): Promise<void> {
  return checkWindowsPermissions('pipe', pipeName);
}

export async function checkPrivateFile(path: string): Promise<void> {
  if (process.platform === 'win32') {
    await checkWindowsPermissions('file', path);
    return;
  }
  const info = await lstat(path);
  if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0) {
    throw new Error('Station discovery file must be owned and accessible only by the current user');
  }
}
