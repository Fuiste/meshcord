import { Effect } from 'effect';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { encodeMeshcoreGroupText } from '@/shared/meshcoreGroupText';

import { useIdentityStore } from '../../stores/identityStore';
import { connectionDriver } from '../drivers/ConnectionDriver';
import { withMeshcoreFloodScopeOverride } from '../meshcoreFloodScopeSend';
import { meshcoreProtocol } from '../protocols/MeshCoreProtocol';
import {
  beginFloodObservation,
  channelFingerprint,
  confirmFloodObservation,
  disconnectFloodObservation,
  observeRadioLog,
  retryQuietFlood,
  sendObservedChannelText,
} from './floodAttempts';
import {
  clearHeardRepeatWindow,
  confirmHeardRepeatWindow,
  observeForwardedChannelPacket,
  openHeardRepeatWindow,
  setMeshcoreHeardRepeatChannelSecrets,
} from './heardRepeatTracker';
import { resendQuietChannel } from './resendQuietChannel';

vi.mock('../sessions/meshcoreSession', () => ({
  tryGetMeshcoreSession: () => ({ getSelfName: () => 'alder' }),
}));

const radio = 'ab'.repeat(32);
const identity = 'radio-1';
const secret = new Uint8Array(16).fill(12);
const key = { radio, channel: 1, timestamp: 3000 };
const open = (id: string) =>
  withMeshcoreFloodScopeOverride(
    () => Promise.resolve(),
    '#base',
    '#field',
    () => {
      beginFloodObservation(
        identity,
        id,
        key.timestamp,
        key.channel,
        '@[wake] copy',
        secret,
        undefined,
        '',
        () => connectionDriver.getHandle(identity),
      );
      confirmFloodObservation(identity, id, 120000);
      return Promise.resolve();
    },
  );

describe('meshcore repeat evidence', () => {
  const handle = {
    sendChannelTextMessage: vi.fn().mockResolvedValue(undefined),
    clearFloodScope: vi.fn().mockResolvedValue(undefined),
    setFloodScope: vi.fn().mockResolvedValue(undefined),
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(connectionDriver, 'getHandle').mockReturnValue(handle);
    vi.spyOn(useIdentityStore, 'getState').mockReturnValue({
      identities: {
        [identity]: {
          id: identity,
          protocol: meshcoreProtocol,
          signature: 'meshcore:pk:' + radio,
          selfNodeNum: 10,
          transports: [],
          createdAt: 0,
          lastSeenAt: 0,
        },
      },
      activeIdentityId: identity,
    });
    vi.stubGlobal('window', {
      meshcord: {
        flood: {
          begin: vi.fn().mockResolvedValue(undefined),
          finish: vi.fn().mockResolvedValue(undefined),
          claim: vi.fn(),
          bind: vi.fn().mockResolvedValue(undefined),
          heard: vi.fn().mockResolvedValue(null),
          read: vi.fn().mockResolvedValue([]),
        },
      },
    });
  });
  afterEach(() => {
    clearHeardRepeatWindow(identity);
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it('records quiet only after the full interval with the same observable radio', async () => {
    observeRadioLog(identity);
    await open('message');
    expect(window.meshcord.flood.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        ...key,
        wireText: '@[wake] copy',
        scope: '#field',
      }),
      expect.any(String),
    );
    await vi.advanceTimersByTimeAsync(119999);
    expect(window.meshcord.flood.finish).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(window.meshcord.flood.finish).toHaveBeenCalledWith(expect.any(String), 'quiet');
  });
  it('marks superseded, disconnected and unsupported windows incomplete', async () => {
    await open('superseded');
    await open('next');
    await vi.advanceTimersByTimeAsync(120000);
    expect(vi.mocked(window.meshcord.flood.finish).mock.calls.map((c) => c[1])).toEqual([
      'incomplete',
      'incomplete',
    ]);
    observeRadioLog(identity);
    await open('disconnected');
    disconnectFloodObservation(identity);
    await vi.advanceTimersByTimeAsync(120000);
    expect(window.meshcord.flood.finish).toHaveBeenLastCalledWith(expect.any(String), 'incomplete');
  });
  it('accepts only a decryptable matching group text with a forwarded RF path', async () => {
    const now = Date.now();
    const sentAtSec = Math.floor(now / 1000);
    observeRadioLog(identity);
    setMeshcoreHeardRepeatChannelSecrets([{ index: key.channel, secret }]);
    await withMeshcoreFloodScopeOverride(
      () => Promise.resolve(),
      '',
      undefined,
      () => {
        openHeardRepeatWindow(identity, 'matched', 120000, now, {
          channelIndex: key.channel,
          senderName: 'alder',
          currentHandle: () => connectionDriver.getHandle(identity),
          wireText: 'copy',
          sentAtSec,
        });
        return sendObservedChannelText(handle, key.channel, 'copy').then(() => {
          confirmHeardRepeatWindow(identity, 'matched');
        });
      },
    );
    const journal = window.meshcord.flood;
    const [token, digests] = vi.mocked(journal.bind).mock.calls[0];
    vi.mocked(journal.heard).mockImplementation((_radio, digest) =>
      Promise.resolve(digests.includes(digest) ? { ...key, token } : null),
    );
    const receive = (text: string, path: number[]) => {
      observeForwardedChannelPacket(
        identity,
        encodeMeshcoreGroupText(secret, sentAtSec, text),
        path,
        1,
        10,
      );
    };
    receive('other: copy', [44]);
    receive('alder: copy', []);
    expect(journal.heard).toHaveBeenCalledTimes(1);
    receive('alder: copy', [44]);
    await vi.advanceTimersByTimeAsync(120000);
    expect(journal.heard).toHaveBeenLastCalledWith(radio, digests[0]);
    expect(journal.finish).not.toHaveBeenCalled();
  });
  it('never transmits after a rejected claim and records ambiguous radio failure', async () => {
    const journal = window.meshcord.flood;
    const transmit = vi.fn().mockRejectedValue(new Error('disconnected'));
    vi.mocked(journal.claim).mockRejectedValueOnce(new Error('already claimed'));
    await expect(
      Effect.runPromise(retryQuietFlood(key, 'aa'.repeat(32), transmit)),
    ).rejects.toThrow();
    expect(transmit).not.toHaveBeenCalled();
    vi.mocked(journal.claim).mockResolvedValue({
      ...key,
      channelFingerprint: 'aa'.repeat(32),
      wireText: 'test',
      scope: '',
    });
    await expect(
      Effect.runPromise(retryQuietFlood(key, 'aa'.repeat(32), transmit)),
    ).rejects.toThrow();
    expect(journal.finish).toHaveBeenCalledWith(expect.any(String), 'incomplete');
  });

  it('re-sends the exact wire text and restores the current radio scope', async () => {
    const journal = window.meshcord.flood;
    const wireText = '@[larch] repeat 📡';
    setMeshcoreHeardRepeatChannelSecrets([{ index: key.channel, secret }]);
    vi.mocked(journal.claim).mockResolvedValue({
      ...key,
      scope: '',
      wireText,
      channelFingerprint: channelFingerprint(secret)!,
    });
    observeRadioLog(identity);
    await Effect.runPromise(resendQuietChannel(key, identity, 'original', '#local'));
    expect(handle.clearFloodScope).toHaveBeenCalledOnce();
    expect(handle.sendChannelTextMessage).toHaveBeenCalledWith(key.channel, wireText);
    expect(handle.setFloodScope).toHaveBeenCalledOnce();
    expect(journal.begin).not.toHaveBeenCalled();
    setMeshcoreHeardRepeatChannelSecrets([{ index: key.channel, secret: new Uint8Array(16) }]);
    await vi.advanceTimersByTimeAsync(120000);
    expect(vi.mocked(journal.finish).mock.calls.map((entry) => entry[1])).toEqual(['incomplete']);
  });
});
