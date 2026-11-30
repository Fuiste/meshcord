import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MeshcordOnboarding } from './MeshcordOnboarding';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('meshcord onboarding', () => {
  it('imports from the selected profile and shows the count without connecting', async () => {
    const pick = vi.fn<Window['meshcord']['profile']['importCascadia']>();
    const restart = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('electronAPI', { restartApp: restart });
    vi.stubGlobal('meshcord', { profile: { importCascadia: pick } });
    pick.mockResolvedValueOnce({ cancelled: false, messages: 1, contacts: 1, boardEntries: [] });
    const chooseRadio = vi.fn();
    const refresh = vi.fn().mockResolvedValue(undefined);
    render(
      <MeshcordOnboarding chooseRadio={chooseRadio} openOffline={vi.fn()} onImported={refresh} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'import cascadia profile' }));
    expect(await screen.findByText(/messages \(1\).*contacts \(1\)/i)).toBeVisible();
    expect(pick).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole('button', { name: 'reopen meshcord' }));
    expect(restart).toHaveBeenCalledOnce();
    expect(chooseRadio).not.toHaveBeenCalled();
  });

  it('leaves radio selection untouched when opening offline or dismissing setup', async () => {
    const chooseRadio = vi.fn(),
      openOffline = vi.fn();
    render(
      <MeshcordOnboarding
        chooseRadio={chooseRadio}
        openOffline={openOffline}
        onImported={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'open offline' }));
    await user.keyboard('{Escape}');
    expect(openOffline).toHaveBeenCalledTimes(2);
    expect(chooseRadio).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'choose a radio' }));
    expect(chooseRadio).toHaveBeenCalledOnce();
  });
});
