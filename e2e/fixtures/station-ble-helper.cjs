// Simulated WinRT helper process. Its only network peer is the loopback companion fixture.
const net = require('node:net');
const readline = require('node:readline');

const [port, verb, address] = process.argv.slice(2);
const known = '001122334455';
if (verb === 'scan') {
  console.log(JSON.stringify({ address: known, name: 'Fixture BLE', paired: true, nearby: true }));
} else if (address !== known) {
  console.error('Unknown fixture companion');
  process.exitCode = 1;
} else if (verb === 'pair') {
  console.log('PAIRED');
} else if (verb === 'connect') {
  const socket = net.connect(Number(port), '127.0.0.1', () => console.log('READY'));
  const lines = readline.createInterface({ input: process.stdin });
  let pending = Buffer.alloc(0);
  socket.on('error', () => {
    process.exitCode = 1;
  });
  socket.on('close', () => {
    lines.close();
    process.stdin.destroy();
  });
  socket.on('data', (chunk) => {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 3) {
      if (pending[0] !== 62) throw new Error('Invalid fixture frame');
      const length = pending.readUInt16LE(1);
      if (pending.length < length + 3) return;
      console.log('RX ' + pending.subarray(3, 3 + length).toString('base64'));
      pending = pending.subarray(3 + length);
    }
  });
  lines.on('line', (line) => {
    if (line === 'CLOSE') {
      socket.end();
      return;
    }
    if (!line.startsWith('WRITE ')) throw new Error('Unexpected BLE operation');
    const payload = Buffer.from(line.slice(6), 'base64');
    if (payload[0] === 60) throw new Error('Serial framing crossed into BLE');
    const header = Buffer.from([60, 0, 0]);
    header.writeUInt16LE(payload.length, 1);
    socket.write(Buffer.concat([header, payload]));
  });
  lines.on('close', () => socket.end());
}
