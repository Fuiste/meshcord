import assert from 'node:assert/strict';
import { mkdtemp, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';

// Exercise both default paths only on an ephemeral runner. Local smokes set --user-data-dir.
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
const preview = join(process.env.APPDATA, 'meshcord station preview');
const fresh = join(process.env.APPDATA, 'meshcord 2');
await assert.rejects(stat(preview), { code: 'ENOENT' });
const home = await mkdtemp(join(tmpdir(), 'meshcord-upgrade-'));
const env = { ...process.env, MESHCORD_STATION_HOME: join(home, 'stations') };
const executablePath = resolve(process.argv[2]);
const key = 'meshcord.station.fixture.draft';

async function openDesktop(expected, args, visit) {
  const desktop = await electron.launch({ executablePath, args, env });
  try {
    const location = await desktop.evaluate(({ app }) => app.getPath('userData'));
    assert.equal(resolve(location).toLowerCase(), expected.toLowerCase());
    const page = await desktop.firstWindow();
    await page.getByRole('button', { name: 'open station', exact: true }).waitFor();
    if (visit) await visit(page);
  } finally {
    await desktop.close();
  }
}
await openDesktop(preview, ['--user-data-dir=' + preview], (page) =>
  page.evaluate((key) => localStorage.setItem(key, 'draft from preview'), key),
);
await openDesktop(preview, [], async (page) => {
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), 'draft from preview');
});
const explicit = join(home, 'override');
await openDesktop(explicit, ['--user-data-dir=' + explicit], async (page) => {
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), null);
});
await openDesktop(fresh, ['--user-data-dir=' + fresh], (page) =>
  page.evaluate((key) => localStorage.setItem(key, 'existing stable draft'), key),
);
await openDesktop(fresh, [], async (page) => {
  assert.equal(
    await page.evaluate((key) => localStorage.getItem(key), key),
    'existing stable draft',
  );
});
console.log('stable, preview and explicit Chromium profiles verified');
