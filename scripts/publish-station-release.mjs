import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

function github(args, allowMissing = false) {
  const result = spawnSync('gh', args, { encoding: 'utf8' });
  if (result.error) throw result.error;
  if (allowMissing && result.status === 1 && result.stderr.trim() === 'release not found')
    return null;
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

const normalizeNotes = (value) => value.replaceAll('\r\n', '\n').trim();

export async function publishStationRelease({ root, tag, repo, sha, run = github }) {
  assert.match(tag ?? '', /^v\d+\.\d+\.\d+$/);
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.ok(repo, 'publishing requires a repository');
  const { version } = JSON.parse(
    await readFile(join(root, 'resources/station/product.json'), 'utf8'),
  );
  assert.equal(tag, 'v' + version);
  const notes = join(root, '.github/releases', tag + '.md');
  const body = normalizeNotes(await readFile(notes, 'utf8'));
  assert.ok(body, 'release notes are empty');
  const title = 'meshcord ' + version;
  const directory = join(root, 'release/station');
  const manifest = 'SHA256SUMS';
  const names = [
    'meshcord-' + version + '-win-x64-setup.exe',
    'meshcord-cli-' + version + '-win-x64.zip',
  ];
  const expected = new Map();
  assert.deepEqual((await readdir(directory)).sort(), [...names, manifest].sort());
  for (const name of [...names, manifest]) {
    const file = join(directory, name);
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    expected.set(name, { digest: 'sha256:' + hash.digest('hex'), size: (await stat(file)).size });
  }
  const sums = (await readFile(join(directory, manifest), 'utf8')).trimEnd().split(/\r?\n/);
  assert.deepEqual(
    sums,
    names.map((name) => expected.get(name).digest.slice(7) + '  ' + name),
  );
  function verifyTag() {
    // The commits endpoint peels annotated tags to the underlying commit.
    const remote = run(['api', 'repos/' + repo + '/commits/' + tag, '--jq', '.sha']);
    assert.equal(remote.trim(), sha, 'remote release tag moved');
  }
  function releaseCommand(args, optional = false) {
    return run(['release', ...args, '--repo', repo], optional);
  }
  function getRelease(optional = false) {
    // gh resolves pending draft tags as well as published tags.
    const fields = 'tagName,targetCommitish,name,body,isPrerelease,isDraft,assets';
    const data = releaseCommand(['view', tag, '--json', fields], optional);
    return data === null ? null : JSON.parse(data);
  }
  function verifiedAssets(release) {
    assert.equal(release.tagName, tag);
    assert.ok([sha, 'main'].includes(release.targetCommitish), 'unexpected release target');
    assert.equal(release.name, title);
    assert.equal(normalizeNotes(release.body), body);
    assert.equal(release.isPrerelease, false);
    const present = new Set();
    for (const asset of release.assets) {
      assert.ok(
        expected.has(asset.name) && !present.has(asset.name),
        'unexpected release asset: ' + asset.name,
      );
      assert.equal(asset.state, 'uploaded');
      assert.deepEqual(
        { digest: asset.digest, size: asset.size },
        expected.get(asset.name),
        asset.name,
      );
      present.add(asset.name);
    }
    return present;
  }

  verifyTag();
  let release = getRelease(true);
  if (!release) {
    releaseCommand([
      'create',
      tag,
      '--verify-tag',
      '--draft',
      '--target',
      sha,
      '--title',
      title,
      '--notes-file',
      notes,
    ]);
    release = getRelease();
  }
  const present = verifiedAssets(release);
  const missing = [...expected.keys()].filter((name) => !present.has(name));
  if (missing.length) {
    assert.ok(release.isDraft, 'a published release has missing assets');
    releaseCommand(['upload', tag, ...missing.map((name) => join(directory, name))]);
  }
  const uploaded = getRelease();
  assert.equal(verifiedAssets(uploaded).size, expected.size);
  verifyTag();
  if (uploaded.isDraft) releaseCommand(['edit', tag, '--draft=false', '--latest']);
  assert.equal(getRelease().isDraft, false);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.ok(process.env.GH_TOKEN, 'missing workflow token');
  await publishStationRelease({
    root: process.cwd(),
    tag: process.env.GITHUB_REF_NAME,
    repo: process.env.GITHUB_REPOSITORY,
    sha: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  });
}
