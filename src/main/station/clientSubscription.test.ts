import { expect, it, vi } from 'vitest';

import type { StationChange } from '../../shared/stationEvents';
import { StationRemoteError } from './clientApi';
import { createClientSubscription } from './clientSubscription';

it('keeps the stream between acknowledged pulls and closes it on detach', async () => {
  const disposed = vi.fn();
  const open = vi.fn(async function* (_directory: string, after: string, signal: AbortSignal) {
    try {
      yield await Promise.resolve([{ cursor: after, kind: 'checkpoint' }] as StationChange[]);
      yield [
        {
          kind: 'message.created',
          cursor: 's:2',
          conversation_id: 'room',
          radio_id: 'r',
          entity_id: 'msg',
        },
      ] as StationChange[];
      yield [{ cursor: 's:3', kind: 'checkpoint' }] as StationChange[];
    } finally {
      disposed(signal.aborted);
    }
  });
  const subscription = createClientSubscription(open);
  await subscription.next('fixture', 's:1');
  expect(await subscription.next('fixture', 's:1')).toMatchObject([{ cursor: 's:2' }]);
  expect(await subscription.next('fixture', 's:2')).toMatchObject([{ cursor: 's:3' }]);
  expect(open).toHaveBeenCalledTimes(1);
  subscription.cancel();
  await vi.waitFor(() => {
    expect(disposed).toHaveBeenCalledWith(true);
  });
});

it('requests a new projection if the station expires the cursor', async () => {
  async function* expired(): AsyncGenerator<StationChange[]> {
    yield await Promise.reject(new StationRemoteError('resync_required', 'expired'));
  }
  expect(await createClientSubscription(expired).next('fixture', 'old')).toBe('resync');
});
