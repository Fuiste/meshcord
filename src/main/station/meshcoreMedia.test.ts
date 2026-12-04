import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { encodeData } from '../../shared/meshcordMedia/wire';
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
