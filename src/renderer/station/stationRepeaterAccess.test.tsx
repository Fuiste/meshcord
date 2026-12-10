import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { RepeaterDesktopApi } from '../../shared/stationRepeater';
import { StationRepeater } from './StationRepeater';

const profile = 'field';
const radio = 'a'.repeat(64);
const peer = 'b'.repeat(64);

function setup() {
  const api = {
    repeaterRole: vi.fn().mockResolvedValue(null),
    repeaterSavedRoles: vi.fn().mockResolvedValue(['guest']),
    repeaterForgetPassword: vi.fn(),
    repeaterCredentialLogin: vi.fn(),
    repeaterAction: vi.fn(),
    repeaterOperation: vi
      .fn()
      .mockResolvedValue({ state: 'complete', result: { role: 'readonly' } }),
    nodePaths: vi.fn(),
  } satisfies RepeaterDesktopApi;
  render(
    <StationRepeater
      api={api}
      profile={profile}
      radio={radio}
      peer={peer}
      connected
      inInventory
      pane="manage"
      onObserved={vi.fn()}
    />,
  );
  return api;
}

it('keeps a typed login one-time by default even with a saved guest password', async () => {
  const api = setup();
  await screen.findByRole('button', { name: 'log in as saved guest' });
  expect(api.repeaterCredentialLogin).not.toHaveBeenCalled();
  const remember = screen.getByRole('checkbox', { name: 'remember on this device' });
  expect(remember).toBeDisabled();
  fireEvent.change(screen.getByLabelText('repeater password'), { target: { value: 'fixture' } });
  expect(remember).not.toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'log in' }));
  await screen.findByText('access · readonly');
  expect(api.repeaterAction).toHaveBeenCalledWith(
    profile,
    expect.objectContaining({ kind: 'repeater.login', radio_id: radio, peer_key: peer }),
    'fixture',
  );
  expect(api.repeaterCredentialLogin).not.toHaveBeenCalled();
});

it('clears a refused password, resets opt-in and distinguishes a local save failure from a failed login', async () => {
  const api = setup();
  api.repeaterCredentialLogin
    .mockRejectedValueOnce(new Error('access denied'))
    .mockResolvedValueOnce({ role: 'admin', operation_id: 'second', remembered: false });
  await screen.findByRole('button', { name: 'log in as saved guest' });
  const password = screen.getByLabelText('repeater password');
  const remember = screen.getByRole('checkbox', { name: 'remember on this device' });
  const login = screen.getByRole('button', { name: 'log in' });
  fireEvent.change(password, { target: { value: 'incorrect' } });
  fireEvent.click(remember);
  fireEvent.click(login);
  expect(await screen.findByRole('alert')).toHaveTextContent('access denied');
  expect(password).toHaveValue('');
  expect(remember).not.toBeChecked();
  fireEvent.change(password, { target: { value: 'fixture' } });
  fireEvent.click(remember);
  fireEvent.click(login);
  await screen.findByText('access · admin');
  await waitFor(() =>
    expect(screen.getByRole('alert')).toHaveTextContent('password could not be saved'),
  );
  expect(api.repeaterCredentialLogin).toHaveBeenLastCalledWith(profile, radio, peer, {
    mode: 'remember',
    password: 'fixture',
  });
  expect(screen.queryByRole('button', { name: 'forget saved admin password' })).toBeNull();
  expect(api.repeaterAction).not.toHaveBeenCalled();
});
