import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import { importCascadiaProfile } from './importCascadiaProfile';

const directoryKey = 'mesh-client:board-hosts:v1:meshcore%3Afixture';
const secondKey = 'mesh-client:board-hosts:v1:meshcore%3Asecond';
const result = {
  cancelled: false,
  messages: 8,
  contacts: 3,
  boardEntries: [
    [directoryKey, 'stored boards'],
    [secondKey, 'second identity'],
    ['mesh-client:serial-port', 'not imported'],
  ] as (readonly [string, string])[],
};

describe('cascadia profile transfer', () => {
  it('merges allowed entries without overwriting meshcord preferences', async () => {
    const entries = new Map([[directoryKey, 'meshcord boards']]);
    const storage = {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => {
        entries.set(key, value);
      },
    };
    expect(
      await Effect.runPromise(importCascadiaProfile(() => Promise.resolve(result), storage)),
    ).toEqual(result);
    expect([...entries]).toEqual([
      [directoryKey, 'meshcord boards'],
      [secondKey, 'second identity'],
    ]);
  });

  it('preserves preference state when the folder picker is cancelled or fails', async () => {
    const storage = { getItem: vi.fn(), setItem: vi.fn() };
    await Effect.runPromise(
      importCascadiaProfile(() => Promise.resolve({ ...result, cancelled: true }), storage),
    );
    const failed = await Effect.runPromise(
      importCascadiaProfile(() => Promise.reject(new Error('busy')), storage).pipe(Effect.flip),
    );
    expect(failed.stage).toBe('read');
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('identifies partial preference writes so the user can retry', async () => {
    const storage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('full');
      },
    };
    const failed = await Effect.runPromise(
      importCascadiaProfile(() => Promise.resolve(result), storage).pipe(Effect.flip),
    );
    expect(failed.stage).toBe('preferences');
  });
});
