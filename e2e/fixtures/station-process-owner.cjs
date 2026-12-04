// Loaded only by the test's detached station children. Release two real CLI starts together,
// then stop their test-owned server even if Playwright exits before its cleanup finishes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const control = process.env.MESHCORD_E2E_CHILD_CONTROL;
if (
  control &&
  path.basename(process.argv[1] || '') === 'meshcord.cjs' &&
  process.argv.includes('serve')
) {
  if (
    path.dirname(fs.realpathSync(control)) !== fs.realpathSync(os.tmpdir()) ||
    !/^mesh-e2e-[A-Za-z0-9]+$/.test(path.basename(control)) ||
    !fs.existsSync(path.join(control, '.mesh-e2e-profile'))
  )
    throw new Error('Test process requires an owned profile');
  const marker = (name) => path.join(control, name);
  fs.writeFileSync(marker('started-' + process.pid), 'started', { flag: 'wx' });
  process.once('exit', () => fs.writeFileSync(marker('exited-' + process.pid), 'exited'));
  const deadline = Date.now() + 15000;
  const waiter = new Int32Array(new SharedArrayBuffer(4));
  while (!fs.existsSync(marker('start-fixture')) && Date.now() < deadline)
    Atomics.wait(waiter, 0, 0, 20);
  if (!fs.existsSync(marker('start-fixture'))) throw new Error('Station start barrier timed out');
  const expires = Date.now() + 90000;
  const interval = setInterval(() => {
    if (Date.now() > expires || fs.existsSync(marker('stop-fixture'))) {
      clearInterval(interval);
      process.emit('SIGTERM');
    }
  }, 100);
  interval.unref();
}
