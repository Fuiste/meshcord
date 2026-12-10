import { createHash } from 'node:crypto';

import { Effect } from 'effect';
import { TestClock } from 'effect/testing';
import { expect, it, vi } from 'vitest';

import { encodeMeshcoreGroupText } from '../../shared/meshcoreGroupText';
import type { AnalyzerSource } from '../../shared/stationAnalyzer';
import { analyzerChannelFingerprint, analyzerChannelKey } from './analyzerChannelIdentity';
import { makeAnalyzerReader, normalizeAnalyzerUrl, previewAnalyzer } from './analyzerCoreScope';
import type { AnalyzerRead } from './analyzerHttp';
import { startAnalyzerSources } from './analyzerService';
import { openStationStore } from './store';

it('sleeps between configuration changes and recovers a failed inventory read', async () => {
  const inventory = vi.fn(() => Promise.resolve({ sources: [] }));
  const store = { analyzerSources: inventory, analyzerBatch: vi.fn(), analyzerStatus: vi.fn() };
  const program = Effect.scoped(
    Effect.gen(function* () {
      const wake = yield* startAnalyzerSources(store, () => {});
      yield* TestClock.adjust('1 hour');
      expect(inventory).toHaveBeenCalledTimes(1);
      inventory.mockRejectedValueOnce(new Error('busy'));
      wake();
      yield* TestClock.adjust('3 seconds');
      expect(inventory).toHaveBeenCalledTimes(3);
      yield* TestClock.adjust('1 hour');
      expect(inventory).toHaveBeenCalledTimes(3);
    }),
  );
  await Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())));
});

const base = 'https://fixture.example';
const at = Date.UTC(2026, 11, 10, 14);
const radio = '12'.repeat(32);
const key = analyzerChannelKey('Public')!;
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const fingerprint = digest(key);
const binding = {
  conversation_id: 'channel-fixture',
  channel: 'Public',
  fingerprint,
  enabled_since: at,
  cursor: at,
};

function sample(text: string, received: number) {
  const ts = Math.floor(received / 1000);
  const inner = encodeMeshcoreGroupText(key, ts, 'fixture: ' + text);
  return {
    inner,
    packet: {
      packet: { raw_hex: Buffer.concat([Buffer.from([0x15, 1, 0xab]), inner]).toString('hex') },
    },
    row: {
      packetHash: digest(Buffer.concat([Buffer.from([5]), inner])).slice(0, 16),
      packetId: Math.round(received),
      sender: 'fixture',
      text,
      sender_timestamp: ts,
      first_seen: new Date(received).toISOString(),
      timestamp: new Date(received + 5000).toISOString(),
      observers: ['one', 'two'],
      hops: 5,
      snr: -8,
      repeats: 3,
    },
  };
}

it('restarts a failed child without polling the registry or changing its configuration', async () => {
  const source: AnalyzerSource = {
    source_id: 'fixture',
    base_url: base,
    name: 'demo',
    radio_id: radio,
    enabled: true,
    bindings: [binding],
    revision: 1,
    state: 'connecting',
    error: null,
    gap: false,
    last_success_at: null,
  };
  const analyzerSources = vi.fn(() => Promise.resolve({ sources: [source] }));
  const analyzerBatch = vi.fn(() => Promise.resolve());
  const wakeups = vi
    .fn(() => ({ wait: () => Promise.resolve(), close: () => Promise.resolve() }))
    .mockImplementationOnce(() => {
      throw new Error('fixture wakeup setup failed');
    });
  const program = Effect.scoped(
    Effect.gen(function* () {
      yield* startAnalyzerSources(
        { analyzerSources, analyzerBatch, analyzerStatus: () => Promise.resolve() },
        () => {},
        {
          now: () => at,
          wakeups,
          reader: () => makeAnalyzerReader(() => Promise.resolve({ messages: [] })),
        },
      );
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          expect(wakeups).toHaveBeenCalledTimes(1);
        }),
      );
      yield* TestClock.adjust('3 seconds');
      yield* Effect.promise(() =>
        vi.waitFor(() => {
          expect(analyzerBatch).toHaveBeenCalledTimes(1);
        }),
      );
      expect(analyzerSources).toHaveBeenCalledTimes(2);
      expect(wakeups).toHaveBeenCalledTimes(2);
    }),
  );
  await Effect.runPromise(program.pipe(Effect.provide(TestClock.layer())));
});

it('previews supported public selectors at the site prefix without sharing radio settings', async () => {
  const read = vi.fn<AnalyzerRead>().mockResolvedValue({
    channels: [
      { name: 'Public', hash: 'Public' },
      { name: '#field', hash: '#field' },
      { name: 'private', hash: 'private' },
      { name: '#other', hash: '#field' },
      { name: '#locked', hash: '#locked', encrypted: true },
    ],
  });
  const preview = await previewAnalyzer(base + '/region/#/channels', undefined, read);
  expect(read.mock.calls[0][0].href).toBe(base + '/region/api/channels');
  expect(preview.channels.map((c) => c.channel).sort()).toEqual(['#field', 'Public']);
  expect(preview.channels.find((c) => c.name === 'Public')?.fingerprint).toBe(fingerprint);
  expect(() => normalizeAnalyzerUrl('https://user:password@fixture.example')).toThrow();
  expect(() => normalizeAnalyzerUrl('http://localhost')).toThrow();
  expect(() => normalizeAnalyzerUrl('https://127.0.0.1')).toThrow();
});

it('preserves equal-time observations across overlap, verifies original wire bytes and reports a bounded gap', async () => {
  const now = at + 40 * 60_000;
  const old = sample('outside replay', at + 30_000),
    a = sample('first', now - 1000),
    b = sample('second', now - 1000);
  const wrong = sample('wrong channel', now);
  const other = encodeMeshcoreGroupText(
    analyzerChannelKey('#elsewhere')!,
    Math.floor(now / 1000),
    'fixture: wrong channel',
  );
  const wrongRaw = {
    packet: { raw_hex: Buffer.concat([Buffer.from([0x15, 0]), other]).toString('hex') },
  };
  const read = vi.fn<AnalyzerRead>().mockImplementation((url) => {
    if (url.pathname.endsWith('/messages'))
      return Promise.resolve({
        messages: [
          old.row,
          a.row,
          { ...b.row, text: 'server changed spacing' },
          { ...wrong.row, packetHash: null },
        ],
      });
    return Promise.resolve(url.pathname.endsWith(String(b.row.packetId)) ? b.packet : wrongRaw);
  });
  const reader = makeAnalyzerReader(read);
  const result = await reader(base, binding, now);
  expect(result.gap).toBe(true);
  expect(result.observations.map((o) => o.text)).toEqual(['first', 'second']);
  expect(result.observations[1]).toMatchObject({
    group_digest: digest(b.inner),
    observed_at: now - 1000,
    timestamp: now - 1000,
    observers: ['one', 'two'],
  });
  await reader(base, { ...binding, cursor: now }, now + 1000);
  expect(read.mock.calls.filter(([url]) => url.pathname.includes('/packets/'))).toHaveLength(2);
  expect(analyzerChannelFingerprint('private')).toBeUndefined();
});

it('ingests the real channel history shape through the scoped worker, replay checkpoint and live source revision', async () => {
  let clock = at;
  const db = openStationStore(':memory:', { now: () => clock });
  const { conversation_id } = db.saveChannel({
    radio_id: radio,
    name: 'Public',
    channel_index: 0,
    fingerprint,
  });
  const config = {
    source_id: 'test-source',
    base_url: base,
    radio_id: radio,
    enabled: true,
    name: 'test',
    bindings: [{ channel: 'Public', conversation_id }],
  };
  db.saveAnalyzerSource(config, 'enable');
  const store = {
    analyzerSources: () => Promise.resolve(db.analyzerSources()),
    analyzerStatus: (...args: Parameters<typeof db.analyzerStatus>) => {
      db.analyzerStatus(...args);
      return Promise.resolve();
    },
    analyzerBatch: (...args: Parameters<typeof db.analyzerBatch>) => {
      db.analyzerBatch(...args);
      return Promise.resolve();
    },
  };
  const wakeups = () => ({ wait: () => Promise.resolve(), close: () => Promise.resolve() });
  const observed = [sample('before enabling', at - 1), sample('after enabling', at + 1000)];
  try {
    const read = vi.fn<AnalyzerRead>().mockResolvedValue({ messages: observed.map((m) => m.row) });
    clock += 2000;
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startAnalyzerSources(store, () => {}, {
            now: () => clock,
            reader: () => makeAnalyzerReader(read),
            wakeups,
          });
          yield* Effect.promise(() =>
            vi.waitFor(() => {
              expect(db.analyzerSources().sources[0].state).toBe('live');
            }),
          );
        }),
      ),
    );
    expect(db.history(conversation_id).messages.map((m) => m.text)).toEqual(['after enabling']);
    expect(db.analyzerSources().sources[0].bindings[0].cursor).toBe(clock);
    // Complete an old in-flight poll after the binding is disabled. Its transaction cannot commit.
    let completed = false;
    const request = vi.fn<AnalyzerRead>().mockImplementation(() => {
      db.saveAnalyzerSource({ ...config, enabled: false }, 'pause');
      return Promise.resolve({
        messages: [observed[1].row, sample('late stale source', clock).row],
      });
    });
    clock += 2000;
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* startAnalyzerSources(
            store,
            () => {
              completed = true;
            },
            {
              now: () => clock,
              reader: () => makeAnalyzerReader(request),
              wakeups,
            },
          );
          yield* Effect.promise(() =>
            vi.waitFor(() => {
              expect(completed).toBe(true);
            }),
          );
        }),
      ),
    );
    expect(db.history(conversation_id).messages.map((m) => m.text)).toEqual(['after enabling']);
    expect(db.analyzerSources().sources[0].state).toBe('paused');
  } finally {
    db.close();
  }
});
