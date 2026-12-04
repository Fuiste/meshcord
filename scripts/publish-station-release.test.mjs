import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

import { publishStationRelease } from './publish-station-release.mjs';

const sha = 'a'.repeat(40),
  tag = 'v2.0.0';
const names = ['meshcord-2.0.0-win-x64-setup.exe', 'meshcord-cli-2.0.0-win-x64.zip'];
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
let root, release, uploaded, remoteSha;
let mutations;
const cleanDraft = () => ({
  tagName: tag,
  targetCommitish: 'main',
  isDraft: true,
  isPrerelease: false,
  body: 'notes\r\n\r\ninstall',
  name: 'meshcord 2.0.0',
  assets: [],
});

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'meshcord-release-'));
  await Promise.all(
    ['release/station', 'resources/station', '.github/releases'].map((p) =>
      mkdir(join(root, p), { recursive: true }),
    ),
  );
  await writeFile(
    join(root, 'resources/station/product.json'),
    JSON.stringify({ version: '2.0.0' }),
  );
  await writeFile(join(root, '.github/releases/v2.0.0.md'), 'notes\n\ninstall\n');
  for (const name of names) await writeFile(join(root, 'release/station', name), name);
  await writeFile(
    join(root, 'release/station/SHA256SUMS'),
    names.map((name) => digest(name) + '  ' + name).join('\r\n') + '\r\n',
  );
  release = null;
  mutations = [];
  uploaded = [];
  remoteSha = sha;
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function run(args, optional) {
  if (args[0] === 'api') return remoteSha;
  const action = args[1];
  if (action === 'view') {
    if (!release && !optional) throw Error('no draft');
    return release ? JSON.stringify(release) : null;
  }
  mutations.push(action);
  if (action === 'create') {
    expect(args).toContain('--verify-tag');
    expect(args).toContain('--draft');
    release = cleanDraft();
    release.targetCommitish = sha;
  } else if (action === 'upload') {
    for (const file of args.slice(3, args.indexOf('--repo'))) {
      const body = readFileSync(file),
        name = basename(file);
      uploaded.push(name);
      release.assets.push({
        name,
        size: body.length,
        digest: 'sha256:' + digest(body),
        state: 'uploaded',
      });
    }
  } else if (action === 'edit') {
    expect(args).toContain('--latest');
    release.isDraft = false;
  } else {
    throw Error('unexpected action: ' + action);
  }
  return '';
}
const publish = () => publishStationRelease({ root, repo: 'example/meshcord', tag, sha, run });

it('creates, verifies and publishes once; a matching published rerun is read-only', async () => {
  await publish();
  expect(mutations).toEqual(['create', 'upload', 'edit']);
  mutations = [];
  await publish();
  expect(mutations).toEqual([]);
});
it('resumes a matching draft and uploads only missing assets', async () => {
  release = cleanDraft();
  release.assets = [
    {
      name: names[0],
      digest: 'sha256:' + digest(names[0]),
      size: names[0].length,
      state: 'uploaded',
    },
  ];
  await publish();
  expect(uploaded).toEqual([names[1], 'SHA256SUMS']);
  expect(mutations).toEqual(['upload', 'edit']);
});
it('rejects mismatched assets and incomplete published releases before writing', async () => {
  release = cleanDraft();
  release.assets = [{ name: names[0], digest: 'sha256:bad', size: 1, state: 'uploaded' }];
  await expect(publish()).rejects.toThrow();
  release.assets = [];
  release.isDraft = false;
  await expect(publish()).rejects.toThrow('published release has missing assets');
  expect(mutations).toEqual([]);
});
it('rejects moved tags and malformed manifests before creating a release', async () => {
  remoteSha = 'b'.repeat(40);
  await expect(publish()).rejects.toThrow('remote release tag moved');
  remoteSha = sha;
  await writeFile(join(root, 'release/station/SHA256SUMS'), 'incorrect digest');
  await expect(publish()).rejects.toThrow();
  expect(mutations).toEqual([]);
});
