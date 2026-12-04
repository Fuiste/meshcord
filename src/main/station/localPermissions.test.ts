import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { expect, it } from 'vitest';

import { checkPrivateFile, openPrivateFile, privateDirectory } from './localPermissions';

it.runIf(process.platform === 'win32')(
  'publishes a new file with its own current-user ACL and leaves an existing file alone',
  async () => {
    const root = await mkdtemp(join(tmpdir(), 'meshcord-file-owner-'));
    const directory = join(root, 'private');
    const created = join(directory, 'created');
    const unrelated = join(directory, 'existing');
    try {
      await privateDirectory(directory, true);
      await writeFile(unrelated, 'untouched');
      await expect(openPrivateFile(unrelated)).rejects.toMatchObject({ code: 'EEXIST' });
      const file = await openPrivateFile(created);
      try {
        await checkPrivateFile(created);
        await file.writeFile('fixture');
      } finally {
        await file.close();
      }
      await promisify(execFile)(
        join(process.env.SystemRoot!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          [
            "$ErrorActionPreference = 'Stop'",
            '$new = [IO.FileInfo]::new($env:MESHCORD_TEST_NEW).GetAccessControl()',
            '$old = [IO.FileInfo]::new($env:MESHCORD_TEST_EXISTING).GetAccessControl()',
            '$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User',
            "if ($new.GetOwner([Security.Principal.SecurityIdentifier]) -ne $sid -or !$new.AreAccessRulesProtected) { throw 'new file must have explicit protection' }",
            "if ($old.AreAccessRulesProtected) { throw 'existing file must retain its inherited access rules' }",
          ].join('\n'),
        ],
        {
          env: { ...process.env, MESHCORD_TEST_NEW: created, MESHCORD_TEST_EXISTING: unrelated },
          windowsHide: true,
        },
      );
      expect(await readFile(created, 'utf8')).toBe('fixture');
      expect(await readFile(unrelated, 'utf8')).toBe('untouched');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
);
