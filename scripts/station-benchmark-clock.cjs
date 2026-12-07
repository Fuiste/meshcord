// Loaded only by the benchmark-owned station process. Record the instant AFTER SQLite returns from COMMIT.
const { createWriteStream } = require('node:fs');
const { isMainThread } = require('node:worker_threads');
const { DatabaseSync } = require('node:sqlite');
const { Socket } = require('node:net');
const { join } = require('node:path');

const folder = process.env.MESHCORD_PAINT_FIXTURE;
if (folder) {
  require('./station-soak-probe.cjs');
  const records = createWriteStream(
    join(folder, isMainThread ? 'received.ndjson' : 'committed.ndjson'),
    { flags: 'a' },
  );
  const pattern = /paint-in-(\d+)!/;
  const mark = (id, time, message) =>
    records.write(JSON.stringify({ id: Number(id), ns: time.toString(), message }) + '\n');
  if (isMainThread) {
    const emit = Socket.prototype.emit;
    Socket.prototype.emit = function (kind, data) {
      if (kind === 'data' && Buffer.isBuffer(data)) {
        const at = process.hrtime.bigint();
        const match = pattern.exec(data.toString('latin1'));
        if (match) mark(match[1], at);
      }
      return Reflect.apply(emit, this, arguments);
    };
  } else {
    const pending = new WeakMap();
    const prepare = DatabaseSync.prototype.prepare,
      exec = DatabaseSync.prototype.exec;
    DatabaseSync.prototype.prepare = function (sql, ...rest) {
      const statement = Reflect.apply(prepare, this, [sql, ...rest]);
      if (/INSERT INTO message\s*\(/i.test(sql)) {
        const run = statement.run;
        statement.run = (...args) => {
          const result = Reflect.apply(run, statement, args);
          const match = typeof args[4] === 'string' && pattern.exec(args[4]);
          if (match) pending.set(this, [match[1], String(args[0])]);
          return result;
        };
      }
      return statement;
    };
    DatabaseSync.prototype.exec = function (sql) {
      const result = Reflect.apply(exec, this, [sql]);
      if (sql === 'COMMIT' && pending.has(this)) {
        const at = process.hrtime.bigint();
        const [id, message] = pending.get(this);
        pending.delete(this);
        mark(id, at, message);
      } else if (sql === 'ROLLBACK') {
        pending.delete(this);
      }
      return result;
    };
  }
}
