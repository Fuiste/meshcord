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
  it.each([
    ['{}', { 'ch:0': 'upstream', 'dm:2': 'upstream dm' }],
    ['{"ch:0":"local"}', { 'ch:0': 'local', 'dm:2': 'upstream dm' }],
  ] as const)(
    'imports each missing draft into %s and preserves local edits on retry',
    async (existing, expected) => {
      const key = 'mesh-client:drafts:meshcore';
      const entries = new Map<string, string>([[key, existing]]);
      const storage = {
        getItem: (k: string) => entries.get(k) ?? null,
        setItem: vi.fn((k: string, v: string) => {
          entries.set(k, v);
        }),
      };
      const read = () =>
        Promise.resolve({
          ...result,
          boardEntries: [[key, '{"ch:0":"upstream","dm:2":"upstream dm"}'] as const],
        });
      await Effect.runPromise(importCascadiaProfile(read, storage));
      await Effect.runPromise(importCascadiaProfile(read, storage));
      expect(JSON.parse(entries.get(key)!)).toEqual(expected);
      expect(storage.setItem).toHaveBeenCalledTimes(1);
    },
  );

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
  it.each(['mesh-client:lastRead:meshcore', 'mesh-client:roomsLastRead:meshcore'])(
    'merges the latest per-view marks for %s',
    async (key) => {
      const entries = new Map([[key, '{"0":42,"3":3}']]);
      const storage = {
        getItem: (k: string) => entries.get(k) ?? null,
        setItem: (k: string, v: string) => {
          entries.set(k, v);
        },
      };
      const read = () =>
        Promise.resolve({
          ...result,
          boardEntries: [[key, '{"0":7,"3":10,"9":5,"invalid":"no"}'] as const],
        });
      const adopt = vi.fn();
      await Effect.runPromise(importCascadiaProfile(read, storage, adopt));
      expect(JSON.parse(entries.get(key)!)).toEqual({ 0: 42, 3: 10, 9: 5 });
      expect(adopt).toHaveBeenCalledExactlyOnceWith(
        key.includes('roomsLastRead') ? 'rooms' : 'chat',
        { 0: 7, 3: 10, 9: 5 },
      );
    },
  );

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
