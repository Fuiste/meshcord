import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { notifyFloodChange } from '@/renderer/lib/meshcore/floodAttempts';
import { meshcoreProtocol } from '@/renderer/lib/protocols/MeshCoreProtocol';
import { useIdentityStore } from '@/renderer/stores/identityStore';

import { FloodRetryLine } from './FloodRetryLine';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('enables re-send only for a connected radio with a fully quiet last attempt', async () => {
  const radio = 'ab'.repeat(32);
  const key = { radio, channel: 0, timestamp: 428 };
  useIdentityStore.setState({
    identities: {
      self: {
        id: 'self',
        protocol: meshcoreProtocol,
        signature: 'meshcore:pk:' + radio,
        createdAt: 0,
        lastSeenAt: 0,
        transports: [],
      },
    },
  });
  const read = vi.fn<Window['meshcord']['flood']['read']>();
  vi.stubGlobal('meshcord', { flood: { read } });
  const channelFingerprint = 'aa'.repeat(32);
  read.mockResolvedValue([{ sequence: 1, outcome: 'quiet', channelFingerprint }]);
  const line = (connected: boolean, fingerprint = channelFingerprint) => (
    <FloodRetryLine
      connected={connected}
      identity="self"
      channel={key.channel}
      timestamp={key.timestamp}
      messageId="row"
      radioScope=""
      currentChannelFingerprint={fingerprint}
    />
  );
  const { rerender } = render(line(false));
  const button = await screen.findByRole('button', { name: 're-send message' });
  expect(button).toBeDisabled();
  rerender(line(true));
  expect(button).toBeEnabled();
  rerender(line(true, 'bb'.repeat(32)));
  expect(button).toBeDisabled();

  read.mockResolvedValue([
    { sequence: 1, outcome: 'quiet', channelFingerprint },
    { sequence: 2, outcome: 'heard', channelFingerprint },
  ]);
  act(() => {
    notifyFloodChange(key);
  });
  await waitFor(() => {
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
  expect(screen.getByText('repeat heard')).toBeInTheDocument();
  expect(screen.getByText('attempt 2')).toBeInTheDocument();
  read.mockRestore();
});
