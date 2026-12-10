import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { encodeData } from '../../shared/meshcordMedia/wire';
import { decodeRadioMedia } from './meshcoreMedia';
import { connectMeshcoreTcp } from './meshcoreTcp';

it('requires explicit plaintext consent for every direct transfer and verifies the current radio2 route before each packet', async () => {
  const fixture = await startMeshcoreRadio();
  const key = fixture.addChatContact(141, 'Neighbor');
  const s = await connectMeshcoreTcp(
    { host: '127.0.0.1', port: fixture.port },
    { onMessage: vi.fn(), onDisconnect: vi.fn() },
  );
  const bytes = encodeData(246, 2, Buffer.from([3]));
  try {
    fixture.setMediaRoute(true);
    await expect(s.mediaRoute()).resolves.toBe(true);
    await expect(
      s.sendMedia({ kind: 'direct', publicKey: key, allowCleartext: false }, bytes),
    ).rejects.toThrow(/consent/);
    expect(fixture.mediaSends).toHaveLength(0);
    await s.sendMedia({ kind: 'direct', publicKey: key, allowCleartext: true }, bytes);
    expect(fixture.mediaSends).toEqual([{ channel: null, bytes: Buffer.from(bytes) }]);
    fixture.setMediaRoute(false);
    await expect(
      s.sendMedia({ kind: 'direct', publicKey: key, allowCleartext: true }, bytes),
    ).rejects.toThrow(/radio2/);
    expect(fixture.mediaSends).toHaveLength(1);
  } finally {
    await s.close();
    await fixture.close();
  }
});

it.each([
  [0xa0, 'primary'],
  [0xa1, 'radio2'],
  [0xff, null],
] as const)('decodes raw media reception with profile marker %i', (marker, profile) => {
  const frame = Buffer.from([0x84, 0xec, 0xa0, marker, 1, 2]);
  expect(decodeRadioMedia(frame, 'radio', 1234)).toMatchObject({
    bytes: Buffer.from([1, 2]),
    reception: { observed_at: 1234, profile, snr_db: -5 },
  });
});
