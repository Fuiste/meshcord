import type { StationStore } from '../../src/main/station/store';
import type { StationStoreClient } from '../../src/main/station/storeWorker';

/** Exercise the async store boundary with real sqlite and injectable write failures. */
export function fixtureStoreClient(store: StationStore): StationStoreClient {
  return Object.fromEntries(
    Object.entries(store).map(([name, fn]) => [
      name,
      (...args: unknown[]) =>
        Promise.resolve().then(() => (fn as (...xs: unknown[]) => unknown)(...args)),
    ]),
  ) as StationStoreClient;
}
