import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Effect, Exit, Scope } from 'effect';
import { expect, it, vi } from 'vitest';

import { startMeshcoreRadio } from '../../../e2e/fixtures/meshcore-radio';
import { makeRadioRegistry } from './radios';
import { openStationStore } from './store';
import type { StationStoreClient } from './storeWorker';

it.each(['manual disconnect', 'unplug', 'station shutdown'])(
  'drains admitted dms and acknowledgements on %s',
  async (reason) => {
    const root = await mkdtemp(join(tmpdir(), 'meshcord-drain-'));
    const scope = Scope.makeUnsafe();
    const db = openStationStore(':memory:');
    const store = Object.fromEntries(
      Object.entries(db).map(([name, fn]) => [
        name,
        (...args: unknown[]) =>
          Promise.resolve().then(() => (fn as (...xs: unknown[]) => unknown)(...args)),
      ]),
    ) as StationStoreClient;
    const radio = await startMeshcoreRadio();
    const peer = radio.addChatContact(68, 'neighbor');
    let release!: () => void;
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const persist = vi.spyOn(store, 'receiveDirect').mockImplementation(async (msg) => {
      await gate;
      return db.receiveDirect(msg);
    });
    const ack = vi.spyOn(store, 'hearDirectAck');
    const end = () => Effect.runPromise(Scope.close(scope, Exit.void));
    try {
      const registry = await Effect.runPromise(
        makeRadioRegistry(store, () => {}, join(root, 'field')).pipe(
          Effect.provideService(Scope.Scope, scope),
        ),
      );
      const device = db.saveDevice({ device_id: 'fixture', host: '127.0.0.1', port: radio.port });
      const id = await Effect.runPromise(registry.connect(device));
      const original = await Effect.runPromise(registry.selected(id));
      const thread = db.openDirect(id, peer);
      radio.receiveDirect(68, 'first');
      radio.receiveDirect(68, 'second');
      radio.confirmDirect(1, 111);
      // Ordered TCP replies prove all three frames reached the decoder before closing.
      await original.session.contacts();
      expect(persist).toHaveBeenCalledTimes(1);
      let closing: Promise<void>;
      if (reason === 'manual disconnect') closing = Effect.runPromise(registry.disconnect(id));
      else if (reason === 'station shutdown') closing = end();
      else {
        radio.unplug();
        closing = vi.waitFor(() => {
          expect(registry.list()).toHaveLength(0);
        });
      }
      await vi.waitFor(async () => {
        await expect(original.session.contacts()).rejects.toThrow();
      });
      release();
      await closing;
      expect(persist.mock.calls.map(([msg]) => msg.text)).toEqual(['first', 'second']);
      expect(
        db
          .history(thread.conversation_id)
          .messages.map((msg) => msg.text)
          .sort(),
      ).toEqual(['first', 'second']);
      expect(ack).toHaveBeenCalledExactlyOnceWith(id, original.epoch, 1, 111, expect.any(Number));
      if (reason !== 'station shutdown') {
        await Effect.runPromise(registry.connect(device));
        const next = await Effect.runPromise(registry.selected(id));
        expect(next.epoch).not.toBe(original.epoch);
        await next.session.contacts();
        expect(ack).toHaveBeenCalledTimes(1);
      }
    } finally {
      release();
      await end();
      db.close();
      await radio.close();
      await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 50 });
    }
  },
);
