import { randomInt } from 'node:crypto';

import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';

function reject(message: string, code: 'rejected' | 'unknown' | 'invalid' = 'rejected') {
  return new MeshcoreCompanionError({ code, message });
}
/** Only callers that build commands from a closed set of descriptors may invoke the local CLI. */
export async function firmwareText(link: MeshcoreLink, command: string, writing = false) {
  if (Buffer.byteLength(command) > 150 || /[\r\n\0]/.test(command))
    throw reject('Invalid firmware setting command', 'invalid');
  const tag = randomInt(1296).toString(36).padStart(2, '0') + '|';
  const frame = Buffer.concat([Buffer.from([66]), Buffer.from(tag + command)]);
  try {
    const reply = await link.request(frame, (code) => code === 29, writing);
    try {
      if (reply.toString('ascii', 1, 4) !== tag) {
        link.close();
        throw reject(
          'Firmware setting reply did not match its request',
          writing ? 'unknown' : 'rejected',
        );
      }
      return reply.toString('utf8', 4);
    } finally {
      reply.fill(0, 1);
    }
  } finally {
    frame.fill(0, 1);
  }
}
