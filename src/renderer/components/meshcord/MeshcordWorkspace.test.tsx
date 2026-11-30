import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { MeshcordNavigation, MeshcordSidebar } from './MeshcordWorkspace';

describe('meshcord workspace', () => {
  it('keeps network, map, chat and tools reachable in a compact window', async () => {
    const select = vi.fn();
    const tools = vi.fn();
    const toggle = vi.fn();
    render(
      <MeshcordNavigation
        compact
        sidebarOpen={false}
        launcherOpen={false}
        section="boards"
        badgeCounts={{}}
        selectSection={select}
        showTools={tools}
        toggleSidebar={toggle}
      />,
    );
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'Chat' })).toHaveAttribute('aria-current', 'page');
    await user.click(screen.getByRole('button', { name: 'Network' }));
    await user.click(screen.getByRole('button', { name: 'Map' }));
    await user.click(screen.getByRole('button', { name: 'all tools' }));
    await user.click(screen.getByRole('button', { name: 'conversations' }));
    expect(select.mock.calls).toEqual([['network'], ['map']]);
    expect(tools).toHaveBeenCalledOnce();
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('routes items by channel slot, node id or full board public key', async () => {
    const channel = vi.fn(),
      dm = vi.fn(),
      room = vi.fn(),
      board = vi.fn();
    const selectPanel = vi.fn();
    const key = 'ab'.repeat(32);
    localStorage.setItem(
      'meshcord:conversations:v1',
      JSON.stringify({
        version: 0,
        state: {
          byIdentity: {
            'radio-a': { kind: 'dm', id: 12 },
            'radio-b': { kind: 'channel', id: 4 },
          },
        },
      }),
    );
    render(
      <MeshcordSidebar
        identity="radio-a"
        chatActive
        compact={false}
        radioLabel="rpc"
        radioStatus="disconnected"
        channels={[{ index: 4, name: '#local' }]}
        dms={[{ id: 12, label: 'alder' }]}
        rooms={[{ id: 35, label: 'forest' }]}
        boards={[{ publicKey: key, name: 'west forum', adapterId: 'cc1' }]}
        pins={[]}
        incidentCount={0}
        selectChannel={channel}
        selectDm={dm}
        selectRoom={room}
        selectBoard={board}
        selectPanel={selectPanel}
        selectPin={vi.fn()}
        showTools={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: 'alder' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'local' })).not.toHaveAttribute('aria-current');
    for (const label of [
      'local',
      'alder',
      'forest',
      'west forum',
      'Room servers',
      'rpc disconnected',
    ]) {
      await user.click(screen.getByRole('button', { name: label }));
    }
    expect(channel).toHaveBeenCalledWith(4);
    expect(dm).toHaveBeenCalledWith(12);
    expect(room).toHaveBeenCalledWith(35);
    expect(board).toHaveBeenCalledWith(key);
    expect(selectPanel.mock.calls).toEqual([['RoomServers'], ['Connection']]);
  });
});
