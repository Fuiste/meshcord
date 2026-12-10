// Benchmark-only process probe. Loaded by the copied station and its SQLite worker.
const { appendFileSync } = require('node:fs');
const { join } = require('node:path');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { isMainThread, threadId } = require('node:worker_threads');
const { Server } = require('node:https');

const folder = process.env.MESHCORD_PAINT_FIXTURE;
if (folder) {
  const lag = monitorEventLoopDelay({ resolution: 10 });
  lag.enable();
  let subscribers = 0,
    peak = 0,
    sent = 0,
    requests = 0;
  let queuePeak = null;
  if (isMainThread) {
    require('node:diagnostics_channel').subscribe(
      'meshcord.station.store.admission',
      ({ depth }) => {
        queuePeak = Math.max(queuePeak ?? 0, depth);
      },
    );
    const original = Server.prototype.emit;
    Server.prototype.emit = function (kind, ...args) {
      if (kind === 'request') {
        const [req, res] = args;
        if (req.url.startsWith('/v1/events')) {
          subscribers++;
          peak = Math.max(peak, subscribers);
          res.once('close', () => subscribers--);
        }
        requests++;
        for (const name of ['write', 'end']) {
          const method = res[name];
          res[name] = function (chunk, ...rest) {
            if (typeof chunk === 'string' || Buffer.isBuffer(chunk))
              sent += Buffer.byteLength(chunk);
            return Reflect.apply(method, this, [chunk, ...rest]);
          };
        }
      }
      return Reflect.apply(original, this, [kind, ...args]);
    };
  }
  const file = join(folder, 'soak-' + threadId + '.ndjson');
  setInterval(() => {
    const resources = Object.create(null);
    for (const kind of process.getActiveResourcesInfo())
      resources[kind] = (resources[kind] ?? 0) + 1;
    appendFileSync(
      file,
      JSON.stringify({
        at: Date.now(),
        threadId,
        active_events: subscribers,
        peak_events: peak,
        requests,
        queue_peak: queuePeak,
        response_bytes: sent,
        loop_p99_ms: lag.percentile(99) / 1e6,
        resources,
      }) + '\n',
    );
    lag.reset();
    peak = subscribers;
  }, 1000).unref();
}
