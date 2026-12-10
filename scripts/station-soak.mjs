import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { appendFile, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const clock = () => performance.now();

async function processTree(roots) {
  const script = [
    '$ids=@{};foreach($n in ($env:MESH_SOAK_ROOT_PIDS -split ",")){$ids[[int]$n]=$true}',
    '$all=Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId',
    'do{$oldCount=$ids.Count;foreach($p in $all){if($ids.ContainsKey([int]$p.ParentProcessId)){$ids[[int]$p.ProcessId]=$true}}}while($ids.Count -gt $oldCount)',
    '$rows=@(Get-Process -Id ([int[]]$ids.Keys) -ErrorAction SilentlyContinue | ForEach-Object {@{pid=$_.Id;image=$_.ProcessName;private_bytes=$_.PrivateMemorySize64;working_set=$_.WorkingSet64;handles=$_.HandleCount}})',
    'ConvertTo-Json -InputObject $rows -Compress',
  ].join('\n');
  const result = await exec(
    win32.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      windowsHide: true,
      timeout: 10000,
      env: { ...process.env, MESH_SOAK_ROOT_PIDS: roots.join(',') },
    },
  );
  const rows = JSON.parse(result.stdout);
  for (const [index, pid] of roots.entries()) {
    const row = rows.find((r) => r.pid === pid);
    if (row) row.role = ['desktop', 'station', 'cli-watch'][index];
  }
  for (const pid of roots)
    assert(
      rows.some((row) => row.pid === pid),
      'missing fixture process',
    );
  return {
    processes: rows,
    private_bytes: rows.reduce((sum, row) => sum + row.private_bytes, 0),
    working_set: rows.reduce((sum, row) => sum + row.working_set, 0),
  };
}

export async function runStationSoak({
  app,
  page,
  reader,
  radio,
  server,
  watch,
  home,
  minutes,
  cycles,
  watchLines,
  hash,
  stationHash,
  node,
}) {
  const cdp = await page.context().newCDPSession(page);
  const trace = process.env.MESHCORD_BENCH_TRACE;
  if (trace) await writeFile(trace, '', { flag: 'wx' });
  const rootPids = [app.process().pid, server.pid, watch.pid];
  const rows = [],
    start = clock();
  let injected = 0,
    rx = 0;
  function emit() {
    injected++;
    radio.receiveChannel(1, 'relay: soak-frame-' + injected + '!', Math.floor(Date.now() / 1000));
    if (injected % 4 === 0) {
      rx++;
      radio.pushRxLog(Buffer.from([0x15, 3, 1, 2, 3, 12]), -1, -90);
    }
  }
  const initial = Number(reader.prepare('SELECT COUNT(*) n FROM message').get().n);
  const count = () => Number(reader.prepare('SELECT COUNT(*) n FROM message').get().n) - initial;
  async function waitFor(check, msg) {
    for (let i = 0; i < 250; i++) {
      if (await check()) return;
      await delay(40);
    }
    throw new Error(msg);
  }
  async function probeIds() {
    const ids = (await readdir(home))
      .flatMap((file) => {
        const match = /^soak-(\d+)\.ndjson$/.exec(file);
        return match ? [Number(match[1])] : [];
      })
      .sort((a, b) => a - b);
    assert(ids.includes(0) && ids.length >= 2, 'station and store probes must be available');
    return ids;
  }
  const sample = async (label) => {
    const [processes, heap, dom, windows, probes] = await Promise.all([
      processTree(rootPids),
      cdp.send('Runtime.getHeapUsage'),
      cdp.send('Memory.getDOMCounters'),
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().map((w) => ({
          id: w.id,
          visible: w.isVisible(),
          contentsListeners: w.webContents
            .eventNames()
            .reduce((sum, key) => sum + w.webContents.listenerCount(key), 0),
        })),
      ),
      Promise.all(
        (await probeIds()).map(async (id) => {
          const data = (await readFile(join(home, 'soak-' + id + '.ndjson'), 'utf8'))
            .trim()
            .split('\n')
            .filter(Boolean);
          return JSON.parse(data.at(-1));
        }),
      ),
    ]);
    const ledger = reader
      .prepare(
        `SELECT (SELECT count(*) FROM change_log) AS retained_changes,(SELECT count(*) FROM rf_packet) AS raw_packets,
    (SELECT count(*) FROM rf_detail) AS signal_samples,(SELECT count(*) FROM media_artifact) AS media_artifacts,
    (SELECT count(*) FROM operation WHERE state IN ('accepted','dispatching')) AS waiting_sends`,
      )
      .get();
    const item = {
      label,
      elapsed_s: (clock() - start) / 1000,
      injected,
      committed: count(),
      cli_events: watchLines(),
      ...processes,
      renderer_heap: heap.usedSize,
      dom,
      windows,
      probes,
      ledger,
      visible_rows: await page.locator('.station-message').count(),
    };
    assert.equal(windows.length, 1);
    assert(item.visible_rows <= 60);
    assert(item.ledger.retained_changes <= 16384);
    rows.push(item);
    if (trace) await appendFile(trace, JSON.stringify(item) + '\n');
    console.error(
      'soak',
      label,
      'messages',
      item.committed,
      'private MiB',
      Math.round(item.private_bytes / 2 ** 20),
    );
  };
  await delay(2100);
  await sample('initial');
  const census = async (label) => {
    if (process.env.MESHCORD_BENCH_GC_CENSUS !== '1') return;
    await cdp.send('HeapProfiler.collectGarbage');
    await sample(label + '-after-gc');
  };
  await census('initial');
  for (let i = 0; i < cycles; i++) {
    await page.getByRole('button', { name: 'map', exact: true }).click();
    await page.getByRole('heading', { name: 'map', exact: true }).waitFor();
    await page.getByRole('button', { name: 'chat', exact: true }).click();
    await page.locator('.station-row').first().waitFor();
    await page.getByRole('button', { name: 'switch profile', exact: true }).click();
    await page.getByRole('heading', { name: 'open your station' }).waitFor();
    await page.getByRole('button', { name: 'open station', exact: true }).click();
    await page.locator('.station-row').first().waitFor();
  }
  await delay(2100);
  await sample('after-cycles');
  await census('cycles');
  const burst = 80;
  for (let i = 0; i < burst; i++) {
    emit();
    await delay(8);
  }
  await sample('burst');
  await waitFor(() => count() === injected, 'burst did not drain');
  await sample('drained');
  const replayStart = clock(),
    end = replayStart + minutes * 60000;
  let nextSample = replayStart + 60000,
    lastTick = replayStart - 1000;
  while (clock() < end) {
    if (clock() - lastTick >= 995) {
      lastTick = clock();
      emit();
    }
    if (clock() >= nextSample) {
      await sample('replay-' + Math.round((nextSample - replayStart) / 60000));
      nextSample += 60000;
    }
    await delay(50);
  }
  await waitFor(() => count() === injected, 'continuous replay did not drain');
  await delay(2100);
  await sample('end');
  await census('end');
  const retained = Number(
    reader
      .prepare("SELECT count(DISTINCT text) n FROM message WHERE text GLOB 'soak-frame-*!'")
      .get().n,
  );
  assert.equal(retained, injected, 'each input must land once');
  assert(watchLines() > injected);
  assert.equal(
    rows.at(-1).ledger.raw_packets - rows[0].ledger.raw_packets,
    rx,
    'each injected packet must be retained',
  );
  assert.equal(rows.at(-1).ledger.waiting_sends, 0, 'pending sends must drain');
  for (const row of rows.filter((row) => ['after-cycles', 'end'].includes(row.label)))
    assert(row.probes[0].active_events <= 2, 'subscription leak');
  const probes = await Promise.all(
    (await probeIds()).map(async (id) => {
      const items = (await readFile(join(home, 'soak-' + id + '.ndjson'), 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      return {
        thread: id,
        peak_subscriptions: Math.max(...items.map((x) => x.peak_events)),
        worst_1s_loop_p99_ms: Math.max(...items.map((x) => x.loop_p99_ms)),
        final_resources: items.at(-1).resources,
        requests: items.at(-1).requests,
        response_bytes: items.at(-1).response_bytes,
        peak_store_queue: items.at(-1).queue_peak,
      };
    }),
  );
  console.log(
    JSON.stringify(
      {
        minutes,
        cycles,
        archive_messages: initial,
        package_sha256: hash,
        station_sha256: stationHash,
        node,
        unique_new_messages: retained,
        raw_frames_injected: rx,
        probes,
        samples: rows,
      },
      null,
      2,
    ),
  );
}
