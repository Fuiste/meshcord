import { removeFixture } from './station-benchmark-directory.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { DatabaseSync } from 'node:sqlite';
import { build } from 'esbuild';
import { extractFile } from '@electron/asar';
import { _electron as electron } from 'playwright';
import { installPaintProbe, untilPaint } from './station-benchmark-paint.mjs';

const input = process.env.MESHCORD_BENCH_LEGACY_PACKAGE;
if (!input) throw Error('set MESHCORD_BENCH_LEGACY_PACKAGE to the unpacked meshcord 1.1.1 release');
const count = Number(process.env.MESHCORD_BENCH_SAMPLES ?? 200);
if (!Number.isInteger(count) || count < 1 || count > 1000) throw Error('invalid sample count');
const source = resolve(input),
  pkg = JSON.parse(extractFile(join(source, 'resources', 'app.asar'), 'package.json'));
assert.equal(pkg.name, 'meshcord');
assert.equal(pkg.version, '1.1.1', 'the comparison fixture targets the 1.1.1 database schema');
const home = await mkdtemp(join(tmpdir(), 'meshcord-legacy-chat-')),
  copy = join(home, 'package'),
  profile = join(home, 'profile'),
  dbPath = join(profile, 'mesh-client.db');
const env = { ...process.env, APPDATA: join(home, 'roaming'), LOCALAPPDATA: join(home, 'local') };
let app, radio, db;
async function open() {
  app = await electron.launch({
    executablePath: join(copy, 'meshcord.exe'),
    args: [
      '--user-data-dir=' + profile,
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost',
    ],
    env,
  });
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile);
  const page = await app.firstWindow({ timeout: 20000 });
  page.setDefaultTimeout(15000);
  return page;
}
function seed() {
  db = new DatabaseSync(dbPath);
  const keys = db
    .prepare('PRAGMA table_info(meshcore_messages)')
    .all()
    .map((c) => c.name);
  const columns = [
    'channel_idx',
    'payload',
    'timestamp',
    'sender_name',
    'sender_id',
    'to_node',
    'radio_node_id',
    'local_order',
    'received_at',
    'channel_key',
  ].filter((c) => keys.includes(c));
  const insert = db.prepare(
    'INSERT INTO meshcore_messages(' +
      columns.join(',') +
      ') VALUES(' +
      columns.map(() => '?').join(',') +
      ')',
  );
  const peer = db.prepare(
    'INSERT INTO meshcore_contacts(node_id,public_key,adv_name,contact_type,last_advert) VALUES(?,?,?,?,?)',
  );
  const expected = new Map();
  db.exec('BEGIN IMMEDIATE');
  for (let i = 0; i < 1000; i++) {
    const key = Buffer.alloc(32);
    key.writeUInt32LE(2000 + i);
    peer.run(2000 + i, key.toString('hex'), 'fixture station ' + i, 1, 1760000000);
  }
  const base = Date.now() - 2000;
  for (let i = 0; i < 100000; i++) {
    const direct = i % 29 === 0,
      index = direct ? -1 : i % 3 === 0 ? 0 : (i * 7) % 32,
      slot = index < 0 ? -1 : index % 16,
      r = direct ? (i % 4 < 2 ? 171 : 172) : 171 + Math.floor(index / 16);
    const text = 'message ' + i,
      at = base - Math.floor((100000 - i) / 3) * 1000;
    const row = {
      channel_idx: slot,
      payload: text,
      timestamp: Math.floor(at / 1000),
      sender_name: 'fixture peer',
      sender_id: 2000 + (i % 50),
      to_node: direct ? r : null,
      radio_node_id: r,
      local_order: i + 1,
      received_at: at,
      channel_key: direct ? null : Buffer.alloc(16, slot + 1).toString('hex'),
    };
    insert.run(...columns.map((k) => row[k]));
    if (!direct && r === 171) expected.set(slot, text);
  }
  db.exec('COMMIT');
  assert.equal(db.prepare('SELECT count(*) n FROM meshcore_messages').get().n, 100000);
  const newest = db.prepare(
    'SELECT payload FROM meshcore_messages WHERE radio_node_id=? AND channel_idx=? ORDER BY local_order DESC LIMIT 1',
  );
  for (const [slot, text] of expected) assert.equal(newest.get(171, slot).payload, text);
  db.close();
  db = undefined;
  return expected;
}
try {
  await cp(source, copy, { recursive: true });
  await Promise.all(
    [profile, env.APPDATA, env.LOCALAPPDATA].map((dir) => mkdir(dir, { recursive: true })),
  );
  await build({
    entryPoints: ['e2e/fixtures/meshcore-radio.ts'],
    outfile: join(home, 'radio.cjs'),
    platform: 'node',
    format: 'cjs',
    bundle: true,
  });
  const require = createRequire(join(home, 'run.cjs'));
  radio = await require('./radio.cjs').startMeshcoreRadio(171);
  radio.setChats(
    Array.from({ length: 16 }, (_, i) => 'field ' + i),
    [],
  );
  for (let i = 0; i < 500; i++) radio.addChatContact(2000 + i, 'fixture station ' + i);
  let page = await open();
  await page.getByRole('button', { name: 'choose a radio' }).waitFor({ timeout: 45000 });
  await app.close();
  app = undefined;
  const expected = seed();
  page = await open();
  const chooser = page.getByRole('button', { name: 'choose a radio' });
  await chooser.click({ timeout: 45000 });
  const tcp = page.getByRole('radio', { name: 'TCP/IP', exact: true });
  await tcp.click();
  await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
  await page.locator('#connection-meshcore-tcp-port').fill(String(radio.port));
  await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
  const side = page.locator('#meshcord-conversations');
  const button = (slot) =>
    side.getByRole('button', { name: slot === 1 ? /^field 1(?:,|$)/ : /^field 2(?:,|$)/ });
  await button(1).waitFor({ timeout: 30000 });
  await button(1).click();
  await page
    .locator('[data-chat-scroll-root]')
    .getByText(expected.get(1), { exact: true })
    .last()
    .waitFor({ timeout: 15000 });
  await page.bringToFront();
  await installPaintProbe(app, page, true);
  const durations = [],
    rowKeys = new Set();
  let token = 0;
  for (let i = 0; i < count + Math.min(count, 12); i++) {
    const slot = (i % 2) + 1,
      hit = button(slot);
    await hit.scrollIntoViewIfNeeded();
    const box = await hit.boundingBox();
    assert(box);
    const spec = { text: expected.get(slot), token: ++token };
    await page.evaluate((s) => window.meshcordBenchArm(s), spec);
    const at = await app.evaluate(
      ({ BrowserWindow }, point) => {
        const wc = BrowserWindow.getAllWindows()[0].webContents,
          ns = process.hrtime.bigint();
        for (const type of ['mouseDown', 'mouseUp'])
          wc.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
        return ns.toString();
      },
      { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) },
    );
    const observed = await untilPaint(app, page, spec);
    assert(observed.id);
    rowKeys.add(observed.id);
    if (i >= Math.min(count, 12)) durations.push(Number(observed.ns - BigInt(at)) / 1e6);
  }
  assert.equal(rowKeys.size, 2);
  durations.sort((a, b) => a - b);
  const pct = (p) => +durations[Math.ceil((p / 100) * durations.length) - 1].toFixed(2);
  console.log(
    JSON.stringify({
      version: pkg.version,
      app_sha256: createHash('sha256')
        .update(await readFile(join(copy, 'resources', 'app.asar')))
        .digest('hex'),
      electron: await app.evaluate(() => process.versions.electron),
      samples: count,
      messages: 100000,
      contacts: 1000,
      channels: 32,
      receivers: 2,
      verified_visible_sqlite_texts: 2,
      cached: { p50_ms: pct(50), p95_ms: pct(95), p99_ms: pct(99) },
    }),
  );
} catch (cause) {
  if (app) {
    const win = app.windows()[0];
    if (win)
      console.error(
        'fixture screen:',
        (
          await win
            .locator('body')
            .innerText()
            .catch(() => '')
        ).slice(0, 1200),
      );
  }
  throw cause;
} finally {
  db?.close();
  if (app) await app.close();
  await radio?.close();
  await removeFixture(home, 'meshcord-legacy-chat-');
}
