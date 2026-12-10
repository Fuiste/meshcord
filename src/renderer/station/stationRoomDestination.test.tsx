import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import { StationRooms } from './StationRooms';

it('opens a room on a later host page for an offline directory radio', async () => {
  const radio = 'a'.repeat(64),
    first = '1'.repeat(64),
    selected = 'b'.repeat(64);
  const row = (peer_key: string, name: string) => ({
    peer_key,
    name,
    active: false,
    conversation_id: null,
  });
  const api = {
    roomHosts: vi.fn((_profile: string, _radio: string, after?: string) =>
      Promise.resolve(
        after
          ? { hosts: [row(selected, 'ridge room')], memberships: [], next: null }
          : { hosts: [row(first, 'base room')], memberships: [], next: first },
      ),
    ),
    roomAction: vi.fn(),
    roomClientCredential: vi.fn().mockResolvedValue({ saved: false }),
  };
  const snapshot = {
    directory_radios: [radio],
    conversations: [],
    devices: [],
    radios: [],
    cursor: 'test',
  };
  render(
    <StationRooms
      api={api as unknown as StationDesktopApi}
      snapshot={snapshot as unknown as StationDesktopSnapshot}
      radioId={radio}
      initialHost={selected}
      profile="offline"
      openThread={vi.fn()}
    />,
  );
  expect(await screen.findByRole('heading', { name: 'ridge room' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'join room' })).toBeDisabled();
  expect(screen.getByRole('combobox', { name: 'room host' })).toHaveValue(selected);
  expect(api.roomAction).not.toHaveBeenCalled();
});
