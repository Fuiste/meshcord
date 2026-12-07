import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { _electron as electron } from 'playwright';

const exec = promisify(execFile);
const appDirectory = resolve(process.argv[2] ?? 'release/station/win-unpacked');
const resources = join(appDirectory, 'resources');
const runtime = join(resources, 'station');
const home = await mkdtemp(join(tmpdir(), 'meshcord-package-'));
const env = {
  ...process.env,
  MESHCORD_STATION_HOME: join(home, 'stations'),
  MESHCORD_CLIENT_HOME: join(home, 'client'),
};
const options = { env, windowsHide: true, timeout: 15000, cwd: runtime };
const cli = async (...args) =>
  JSON.parse(
    (
      await exec(
        join(runtime, 'node.exe'),
        [join(runtime, 'meshcord.cjs'), '--json', ...args],
        options,
      )
    ).stdout,
  );

async function verifyTerminalStation() {
  const args = ['--profile', 'terminal'];
  const child = spawn(
    join(runtime, 'node.exe'),
    [join(runtime, 'meshcord.cjs'), 'serve', ...args],
    {
      cwd: runtime,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  const limit = 4096;
  let diagnostics = Buffer.alloc(0);
  const record = (chunk) => {
    diagnostics = Buffer.concat([diagnostics, chunk.subarray(-limit)]).subarray(-limit);
  };
  child.stdout.on('data', record);
  child.stderr.on('data', record);
  child.once('error', (error) => record(Buffer.from(error.message)));
  let exit;
  const closed = new Promise((finish) => {
    child.once('close', (code, signal) => {
      exit = { code, signal };
      finish(exit);
    });
  });
  try {
    const deadline = Date.now() + 25000;
    let status;
    while (!exit && Date.now() < deadline) {
      try {
        status = await cli('station', 'status', ...args);
        break;
      } catch (error) {
        if (error.code !== 4) throw error;
        await Promise.race([closed, delay(200)]);
      }
    }
    assert.ok(status, 'bundled cli could not reach the terminal station');
    assert.equal(status.api_version, 1);
    assert.deepEqual(status.radios, []);
    assert.equal((await cli('station', 'stop', ...args)).stopping, true);
    assert.deepEqual(await Promise.race([closed, delay(10000, null, { ref: false })]), {
      code: 0,
      signal: null,
    });
    console.log('packaged terminal station started and stopped');
  } catch (error) {
    console.error(
      'fixture terminal station:',
      exit ?? 'still running',
      diagnostics.toString('utf8'),
    );
    throw error;
  } finally {
    if (!exit) {
      child.kill();
      await closed;
    }
  }
}

let app;
let opened = false;
try {
  const stationNotices = await readFile(join(runtime, 'THIRD-PARTY-NOTICES.txt'), 'utf8');
  assert.match(stationNotices, /effect 4\./);
  assert.match(stationNotices, /@noble\/ed25519/);
  const entries = await readdir(resources);
  assert.deepEqual(entries.filter((name) => name !== 'elevate.exe').sort(), [
    'app.asar',
    'station',
  ]);
  assert.match((await exec(join(runtime, 'node.exe'), ['--version'], options)).stdout, /^v24\./);
  const { stdout: help } = await exec(
    join(runtime, 'node.exe'),
    [join(runtime, 'meshcord.cjs'), '--help'],
    options,
  );
  assert.doesNotMatch(help, /^undefined$/m, 'every command group renders in the bundled cli');
  assert.match(help, /meshcord settings show/);
  assert.match(
    (await exec(join(runtime, 'meshcord-ble.exe'), ['version'], options)).stdout,
    /^meshcord-ble 1/,
  );
  await exec(
    join(runtime, 'node.exe'),
    [
      '-e',
      "const path=require('node:path');require(path.join(process.cwd(),'node_modules/serialport'));const {ClassicLevel}=require(path.join(process.cwd(),'node_modules/classic-level'));const db=new ClassicLevel(process.argv[1]);(async()=>{await db.open();await db.close()})().catch(e=>{console.error(e);process.exitCode=1});",
      join(home, 'binding-check'),
    ],
    options,
  );
  console.log('packaged native bindings loaded');
  await verifyTerminalStation();
  app = await electron.launch({
    executablePath: join(appDirectory, 'meshcord-station.exe'),
    args: ['--user-data-dir=' + join(home, 'desktop')],
    env,
  });
  const product = JSON.parse(
    await readFile(new URL('../resources/station/product.json', import.meta.url), 'utf8'),
  );
  const identity = await app.evaluate(({ app }) => ({
    name: app.getName(),
    version: app.getVersion(),
  }));
  assert.deepEqual(identity, { name: product.productName, version: product.version });
  const page = await app.firstWindow({ timeout: 15000 });
  const rendererNotices = await page.evaluate(async () =>
    (await fetch('./THIRD-PARTY-NOTICES.md')).text(),
  );
  assert.match(rendererNotices, /react-dom/i);
  assert.match(rendererNotices, /leaflet/i);
  const codecLicense = await page.evaluate(async () =>
    (await fetch('./meshcord-codec/COPYING')).text(),
  );
  assert.match(codecLicense, /GNU LESSER GENERAL PUBLIC LICENSE/i);
  page.setDefaultTimeout(15000);
  await page.getByRole('button', { name: 'open station', exact: true }).click();
  opened = true;
  try {
    await page.getByRole('heading', { name: 'add a usb companion' }).waitFor({ timeout: 25000 });
  } catch (error) {
    console.error('fixture desktop:', await page.locator('main').innerText());
    try {
      await cli('station', 'status');
    } catch (stationError) {
      console.error('fixture cli:', stationError.stderr);
    }
    throw error;
  }
  console.log('packaged station attached');
  const first = await cli('station', 'status');
  const pcmBytes = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./meshcord-codec/worker.js', document.baseURI));
        const timeout = setTimeout(() => {
          worker.terminate();
          reject(new Error('packaged voice decoder timed out'));
        }, 10000);
        worker.onmessage = ({ data }) => {
          clearTimeout(timeout);
          worker.terminate();
          if (data.output instanceof Uint8Array) resolve(data.output.length);
          else reject(new Error(data.error || 'packaged voice decoder failed'));
        };
        worker.onerror = () => {
          clearTimeout(timeout);
          worker.terminate();
          reject(new Error('packaged voice worker unavailable'));
        };
        worker.postMessage({ operation: 'decode', mode: '700C', input: new Uint8Array(4) });
      }),
  );
  assert.ok(pcmBytes > 0 && pcmBytes % 2 === 0, 'fixture voice frame decodes to PCM');
  assert.equal(first.api_version, 1);
  assert.deepEqual(first.radios, []);
  // The detached station may retain the test runner's inherited debugger plumbing on Windows.
  // Prove that the actual UI process exited, then allow Playwright to finish after stopping its station.
  const closed = once(app.process(), 'exit', { signal: AbortSignal.timeout(15000) });
  const wrapper = app.close().catch((error) => {
    if (app?.process().exitCode === null) throw error;
  });
  await closed;
  console.log('packaged window closed');
  assert.equal((await cli('station', 'status')).cursor, first.cursor);
  assert.equal((await cli('station', 'stop')).stopping, true);
  await wrapper;
  app = undefined;
  for (let i = 0; i < 100; i++) {
    try {
      await cli('station', 'status');
    } catch {
      opened = false;
      break;
    }
    await delay(50);
  }
  assert.equal(opened, false, 'the station must release the fixture profile');
  console.log('packaged desktop, bundled cli, native bindings and station lifecycle passed');
} finally {
  if (opened) {
    try {
      await cli('station', 'stop');
    } catch (error) {
      console.error('fixture stop failed', error.code);
    }
  }
  if (app) await app.close();
  assert.ok(basename(home).startsWith('meshcord-package-'), 'unexpected fixture directory');
  await rm(home, { recursive: true, force: true, maxRetries: 6, retryDelay: 200 });
}
