import type { Connection } from '@liamcottle/meshcore.js';
import { Deferred, Effect, Exit } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import { applyCompanionRadioSettings } from './companionRadioSettings';
import { MeshcordCompanion, openCompanion } from './meshcordCompanion';

const fixture = () => ({
  open: vi.fn(() => Promise.resolve('radio')),
  getHandle: vi.fn<() => Connection | null>(() => ({}) as Connection),
  close: vi.fn(async () => {}),
});

describe('companion transport ownership', () => {
  it('adopts a discovered handle and leaves the transport open for the live runtime', async () => {
    const port = fixture();
    const conn = {} as Connection;
    port.getHandle.mockReturnValue(conn);
    const command = openCompanion({ type: 'ble', peripheralId: 'fixture' }, false);
    const live = await Effect.runPromise(
      command.pipe(Effect.provideService(MeshcordCompanion, port)),
    );
    expect(live).toEqual({ driverIdentityId: 'radio', conn });
    expect(port.close).not.toHaveBeenCalled();
  });

  it('releases a discovered slot which lost its handle before adoption', async () => {
    const port = fixture();
    port.getHandle.mockReturnValue(null);
    const command = openCompanion({ type: 'serial' }, false);
    await expect(
      Effect.runPromise(command.pipe(Effect.provideService(MeshcordCompanion, port))),
    ).rejects.toMatchObject({ stage: 'attach' });
    expect(port.close).toHaveBeenCalledWith('radio');
  });

  it('closes a late WebSerial grant if the owning operation is interrupted during acquisition', async () => {
    const port = fixture();
    const grant = Deferred.makeUnsafe<string>();
    const opening = Deferred.makeUnsafe<boolean>();
    port.open.mockImplementation(() => {
      Effect.runSync(Deferred.succeed(opening, true));
      return Effect.runPromise(Deferred.await(grant));
    });
    const controller = new AbortController();
    const running = Effect.runPromiseExit(
      openCompanion({ type: 'serial' }, false).pipe(Effect.provideService(MeshcordCompanion, port)),
      { signal: controller.signal },
    );
    await Effect.runPromise(Deferred.await(opening));
    controller.abort();
    Effect.runSync(Deferred.succeed(grant, 'radio'));
    expect(Exit.isFailure(await running)).toBe(true);
    expect(port.close).toHaveBeenCalledExactlyOnceWith('radio');
  });
});

const tuning = { freq: 915000000, bw: 125000, sf: 9, cr: 5, txPower: 12 };
const radio = () => ({ setRadioParams: vi.fn(async () => {}), setTxPower: vi.fn(async () => {}) });

describe('companion radio configuration', () => {
  it('converts frequency to kHz and tracks both acknowledged changes', async () => {
    const port = radio();
    const acknowledged = vi.fn();
    await Effect.runPromise(applyCompanionRadioSettings(() => port, tuning, acknowledged));
    expect(port.setRadioParams).toHaveBeenCalledExactlyOnceWith(915000, 125000, 9, 5);
    expect(port.setTxPower).toHaveBeenCalledExactlyOnceWith(12);
    expect(acknowledged.mock.calls).toEqual([['parameters'], ['power']]);
  });

  it('preserves an acknowledged tuning change when TX power is rejected', async () => {
    const port = radio();
    port.setTxPower.mockRejectedValue(new Error('unavailable'));
    const acknowledged = vi.fn();
    await expect(
      Effect.runPromise(applyCompanionRadioSettings(() => port, tuning, acknowledged)),
    ).rejects.toMatchObject({ stage: 'power' });
    expect(acknowledged).toHaveBeenCalledExactlyOnceWith('parameters');
  });

  it('never applies the second operation to a changed radio', async () => {
    const first = radio(),
      second = radio();
    let current = first;
    first.setRadioParams.mockImplementation(() => {
      current = second;
      return Promise.resolve();
    });
    const acknowledged = vi.fn();
    await expect(
      Effect.runPromise(applyCompanionRadioSettings(() => current, tuning, acknowledged)),
    ).rejects.toMatchObject({ stage: 'connection' });
    expect(first.setTxPower).not.toHaveBeenCalled();
    expect(second.setTxPower).not.toHaveBeenCalled();
    expect(acknowledged).not.toHaveBeenCalled();
  });
});
