import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { DesktopContact } from '../../shared/stationContacts';
import type { StationDesktopApi } from '../../shared/stationDesktop';
import { StationNodeInspector } from './StationNodeInspector';

it('only offers radio import for verified adverts and waits for the command receipt', async () => {
  const radio = 'a'.repeat(64),
    key = 'b'.repeat(64);
  const archived: DesktopContact = {
    public_key: key,
    name: 'field node',
    active: false,
    flags: 0,
    type: 1,
    last_advert_seconds: 0,
    updated_at: 0,
    conversation_id: null,
    latitude: null,
    longitude: null,
  };
  const heard = { ...archived, heard_advert: true, saveable_advert: true };
  const api = {
    nodeObservations: vi.fn().mockResolvedValue({
      radio_id: radio,
      peer_key: key,
      status_at: null,
      telemetry_at: null,
      telemetry_truncated: false,
      series: [],
    }),
    contacts: vi
      .fn()
      .mockResolvedValueOnce({ contacts: [heard] })
      .mockResolvedValue({ contacts: [{ ...heard, active: true }] }),
    command: vi
      .fn()
      .mockRejectedValueOnce(new Error('advert expired'))
      .mockResolvedValue(undefined),
  };
  const refresh = vi.fn();
  const inspector = (peer: DesktopContact, connected: boolean) => (
    <StationNodeInspector
      api={api as unknown as StationDesktopApi}
      profile="test"
      radio={radio}
      peer={peer}
      contact={peer}
      connected={connected}
      revision=""
      modal={false}
      close={vi.fn()}
      onOpenRoom={vi.fn()}
      onOpenConversation={vi.fn()}
      onFavoriteChange={vi.fn()}
      onPinsChange={vi.fn()}
      onContactChange={refresh}
    />
  );
  const { rerender } = render(inspector(archived, true));
  expect(screen.queryByRole('button', { name: 'save to radio' })).toBeNull();
  rerender(inspector(heard, false));
  expect(screen.getByRole('button', { name: 'save to radio' })).toBeDisabled();
  rerender(inspector(heard, true));
  expect(api.command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'save to radio' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('advert expired');
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'save to radio' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('has not confirmed');
  expect(refresh).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'save to radio' }));
  await screen.findByRole('button', { name: 'add to favorites' });
  await vi.waitFor(() => {
    expect(refresh).toHaveBeenCalledWith(
      expect.objectContaining({ public_key: key, active: true }),
    );
  });
  rerender(inspector({ ...heard, active: true }, true));
  expect(await screen.findByText('contact verified in radio inventory')).toBeVisible();
  expect(api.command).toHaveBeenLastCalledWith(
    'test',
    expect.objectContaining({ kind: 'contacts.save_advert', radio_id: radio, peer_key: key }),
  );
  expect(refresh).toHaveBeenCalledTimes(1);
});
