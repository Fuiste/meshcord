import { join } from 'node:path';

import { runStationCli } from './cliRunner';

const shutdown = new AbortController();
const stop = () => {
  shutdown.abort();
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
void runStationCli(process.argv.slice(2), {
  out: process.stdout,
  err: process.stderr,
  signal: shutdown.signal,
  workerPath: join(__dirname, 'station-store-worker.cjs'),
})
  .then(
    (status) => {
      process.exitCode = status;
    },
    (error: unknown) => {
      process.stderr.write(
        (error instanceof Error ? JSON.stringify(error.message) : 'station failed') + '\n',
      );
      process.exitCode = 1;
    },
  )
  .finally(() => {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
  });
