import { execFile } from 'node:child_process';
import { join, toNamespacedPath } from 'node:path';
import { promisify } from 'node:util';

/** Check the published credential independently of the vault's own reader. */
export async function checkCredentialFileAcl(path: string) {
  const powershell = join(
    process.env.SystemRoot!,
    'System32/WindowsPowerShell/v1.0/powershell.exe',
  );
  await promisify(execFile)(
    powershell,
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      [
        "$ErrorActionPreference = 'Stop'",
        '$acl = [IO.FileInfo]::new($env:MESHCORD_TEST_CREDENTIAL).GetAccessControl()',
        '$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User',
        '$rules = @($acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier]))',
        "if (!$acl.AreAccessRulesProtected -or $acl.GetOwner([Security.Principal.SecurityIdentifier]) -ne $sid -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $sid -or $rules[0].IsInherited -or $rules[0].AccessControlType -ne 'Allow') { throw 'credential requires an explicit current-user owner and allow rule' }",
      ].join('\n'),
    ],
    {
      env: { ...process.env, MESHCORD_TEST_CREDENTIAL: toNamespacedPath(path) },
      windowsHide: true,
    },
  );
}
