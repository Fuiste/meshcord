import 'fake-indexeddb/auto';

import { describe, expect, it, vi } from 'vitest';

import type { Envelope } from '@/shared/meshcordMedia/wire';

import { assemble, canServe, directAddress, loadMedia, registerMedia, storePart } from './cache';

describe('durable media cache', () => {
  const env: Envelope = { kind: 'photo', mode: 40, measure: 100, packets: 2, sid: 42, caption: '' };
  it('assembles sparse packets across parallel writes and isolates the original identity and channel', async () => {
    const address = { identity: 'first', channelKey: 'ridges', sid: env.sid };
    const other = { ...address, identity: 'second' };
    const elsewhere = { ...address, channelKey: 'valley' };
    await registerMedia(address, env, 'sender');
    const first = new Uint8Array(156).fill(80),
      final = new Uint8Array([91]);
    await storePart(other, 0, first);
    await storePart(elsewhere, 0, first);
    await storePart(address, 1, final);
    expect(assemble((await loadMedia(address))!)).toBeUndefined();
    await Promise.all([storePart(address, 0, first), storePart(address, 1, final)]);
    expect(await loadMedia(other)).toBeUndefined();
    expect(await loadMedia(elsewhere)).toBeUndefined();
    expect(assemble((await loadMedia(address))!)).toEqual(new Uint8Array([...first, 91]));
    await expect(registerMedia(address, env, 'other sender')).rejects.toThrow('ambiguous');
    await expect(storePart(address, 1, new Uint8Array([12]))).rejects.toThrow('conflicting');
  });
  it('preserves the outgoing data when a request includes the same sid', async () => {
    const address = { identity: 'third', channelKey: 'ridges', sid: env.sid };
    const bytes = new Uint8Array(158).fill(84);
    await registerMedia(address, env, 'self', bytes);
    await storePart(address, 1, new Uint8Array([11]));
    const stored = (await loadMedia(address))!;
    expect(stored.outbound).toBe(true);
    expect(assemble(stored)).toEqual(bytes);
    expect(canServe(stored)).toBe(true);
    expect(canServe({ ...stored, serveUntil: Date.now() - 1 })).toBe(false);
    vi.resetModules();
    const reopened = await import('./cache');
    expect(reopened.assemble((await reopened.loadMedia(address))!)).toEqual(bytes);
  });
  it('rejects ambiguous raw session ids even on distinct direct conversations', async () => {
    const one = { identity: 'user', channelKey: 'dm:' + '11'.repeat(32), sid: env.sid };
    await registerMedia(one, env, 'a');
    expect(await directAddress('user', env.sid)).toEqual(one);
    await registerMedia({ ...one, channelKey: 'dm:' + '22'.repeat(32) }, env, 'b');
    expect(await directAddress('user', env.sid)).toBeUndefined();
  });
});
