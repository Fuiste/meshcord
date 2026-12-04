import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { ToastProvider } from '../Toast';
import { MeshcordWorkspaceActions } from './MeshcordWorkspaceActions';

function renderActions(disabled = false) {
  const handlers = {
    onSync: vi.fn().mockResolvedValue(undefined),
    onSend: vi.fn().mockResolvedValue(undefined),
    onSendZeroHop: vi.fn().mockResolvedValue(undefined),
  };
  render(
    <ToastProvider>
      <MeshcordWorkspaceActions {...handlers} disabled={disabled} />
      <button type="button">Outside</button>
    </ToastProvider>,
  );
  return handlers;
}

it('opens from the keyboard, retains nested picker focus and sends only explicit adverts', async () => {
  const user = userEvent.setup();
  const handlers = renderActions();
  const trigger = screen.getByRole('button', { name: 'workspace actions' });
  await user.tab();
  expect(trigger).toHaveFocus();
  await user.keyboard('{Enter}');
  await user.tab();
  expect(screen.getByRole('button', { name: 'Sync chats from radio' })).toHaveFocus();
  const advertOptions = screen.getByRole('button', { name: 'More advert options' });
  await user.click(advertOptions);
  expect(screen.getByRole('menuitem', { name: 'Zero-hop Advert' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(advertOptions).toHaveFocus();
  expect(trigger).toHaveAttribute('aria-expanded', 'true');
  expect(handlers.onSend).not.toHaveBeenCalled();
  expect(handlers.onSendZeroHop).not.toHaveBeenCalled();
  expect(handlers.onSync).not.toHaveBeenCalled();
  await user.click(advertOptions);
  await user.click(screen.getByRole('menuitem', { name: 'Zero-hop Advert' }));
  expect(handlers.onSendZeroHop).toHaveBeenCalledTimes(1);
  await user.keyboard('{Escape}');
  expect(trigger).toHaveFocus();
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

it('keeps app controls available offline, dismisses language first, and closes when leaving the group', async () => {
  const user = userEvent.setup();
  renderActions(true);
  const trigger = screen.getByRole('button', { name: 'workspace actions' });
  await user.click(trigger);
  expect(screen.getByRole('button', { name: 'Send flood advert' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Sync chats from radio' })).toBeDisabled();
  const language = screen.getByRole('button', { name: 'Select language' });
  await user.click(language);
  expect(screen.getByRole('button', { name: 'English' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  expect(language).toHaveFocus();
  await user.tab();
  expect(screen.getByRole('button', { name: 'Quit' })).toHaveFocus();
  await user.tab();
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await user.click(trigger);
  await user.click(screen.getByRole('button', { name: 'Outside' }));
  expect(trigger).toHaveAttribute('aria-expanded', 'false');
});
