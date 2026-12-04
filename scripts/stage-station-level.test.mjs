import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { stageStationLevel } from './stage-station-level.mjs';

it('loads the packaged leveldb binary from the standalone tree and reads an actual fixture', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'meshcord-packaged-level-'));
  try {
    await stageStationLevel(directory);
    const program = [
      "const {ClassicLevel}=await import('classic-level')",
      "const db=new ClassicLevel('fixture'); await db.put('draft','only a fixture'); if(await db.get('draft')!=='only a fixture')throw Error('read failed'); await db.close()",
      "const {createRequire}=await import('node:module');const req=createRequire(process.cwd()+'/meshcord.cjs')",
      "if(!Object.keys(req.cache).some(k=>k.endsWith('.node')&&k.startsWith(process.cwd())))throw Error('prebuild came from outside the package')",
    ].join('\n');
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', program], {
      cwd: directory,
      env: { ...process.env, NODE_PATH: '' },
      encoding: 'utf8',
    });
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(
      await readFile(
        join(directory, 'node_modules', 'classic-level', 'THIRD-PARTY-NOTICES.txt'),
        'utf8',
      ),
    ).toContain('classic-level 3.');
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 30 });
  }
});
