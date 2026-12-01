import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { boardNodeId } from '@/renderer/lib/cascadiaBoardHosts';
import { useNodeStore } from '@/renderer/stores/nodeStore';

import { MeshcordNavigation, MeshcordSidebar } from './MeshcordWorkspace';

describe('meshcord workspace', () => {
  it('routes a verified dm-backed board to the same inbox once and leaves unrelated peer evidence alone', async () => {
    const host = { publicKey: '01'.padEnd(64, '0'), name: 'ridge board', adapterId: 'dm' as const };
    const identity = 'test-direct-board';
    const id = boardNodeId(host);
    const prior = useNodeStore.getState().nodes;
    useNodeStore.setState({
      nodes: { ...prior, [identity]: { [id]: { nodeId: id, publicKeyHex: host.publicKey } } },
    });
    try {
      const open = vi.fn();
      const props = {
        identity,
        compact: true,
        chatActive: false,
        channels: [],
        rooms: [],
        boards: [host],
        pins: [],
        dms: [{ id, label: 'ridge contact' }],
        dmUnread: new Map([[id, 2]]),
        incidentCount: 0,
        radioLabel: 'local',
        radioStatus: 'connected',
        selectChannel: vi.fn(),
        selectDm: open,
        selectRoom: vi.fn(),
        selectBoard: vi.fn(),
        selectPanel: vi.fn(),
        selectPin: vi.fn(),
        showTools: vi.fn(),
      };
      const view = render(<MeshcordSidebar {...props} />);
      expect(screen.queryByRole('button', { name: /ridge contact/ })).toBeNull();
      await userEvent.click(screen.getByRole('button', { name: 'ridge board, 2 unread' }));
      expect(open).toHaveBeenCalledWith(id);
      const boards = screen.getByRole('button', { name: 'Boards' });
      const dms = screen.getByRole('button', { name: 'Direct messages' });
      await userEvent.click(boards);
      await userEvent.click(dms);
      expect(boards).toHaveAccessibleName('Boards, 2 unread');
      expect(dms).toHaveAccessibleName('Direct messages');
      await userEvent.click(boards);
      await userEvent.click(dms);
      view.rerender(<MeshcordSidebar {...props} identity="other-radio" />);
      expect(screen.getByRole('button', { name: 'ridge contact, 2 unread' })).toBeVisible();
      expect(screen.getByRole('button', { name: 'ridge board' })).toBeVisible();
    } finally {
      useNodeStore.setState({ nodes: prior });
    }
  });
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
        utilities={<button type="button">radio controls</button>}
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
    await user.tab();
    expect(screen.getByRole('button', { name: 'radio controls' })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'conversations' })).toHaveFocus();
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
        channelUnread={
          new Map([
            [4, 113],
            [5, 1],
          ])
        }
        dmUnread={new Map([[12, 2]])}
        roomUnread={new Map([[35, 3]])}
        boardUnread={new Map([[key, 1]])}
        compact={false}
        radioLabel="rpc"
        radioStatus="disconnected"
        channels={[
          { index: 4, name: '#local' },
          { index: 5, name: '#transit' },
        ]}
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
    expect(screen.getByRole('button', { name: 'alder, 2 unread' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('button', { name: 'local, 113 unread' })).not.toHaveAttribute(
      'aria-current',
    );
    expect(screen.getByRole('button', { name: 'local, 113 unread' })).toHaveTextContent('99+');
    const channels = screen.getByRole('button', { name: 'Channels' });
    channels.focus();
    await user.keyboard('{Enter}');
    expect(channels).toHaveAttribute('aria-expanded', 'false');
    expect(channels).toHaveAccessibleName('Channels, 114 unread');
    expect(channels).toHaveTextContent('99+');
    expect(screen.queryByRole('button', { name: 'local, 113 unread' })).toBeNull();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Direct messages' })).toHaveFocus();
    await user.tab({ shift: true });
    await user.keyboard(' ');
    expect(channels).toHaveAttribute('aria-expanded', 'true');
    expect(channels).toHaveAccessibleName('Channels');
    expect(channel).not.toHaveBeenCalled();
    for (const label of [
      'local, 113 unread',
      'alder, 2 unread',
      'forest, 3 unread',
      'west forum, 1 unread',
      'Friends',
      'Contacts',
      'Open Rooms',
      'Room servers',
      'rpc disconnected',
    ]) {
      await user.click(screen.getByRole('button', { name: label }));
    }
    expect(channel).toHaveBeenCalledWith(4);
    expect(dm).toHaveBeenCalledWith(12);
    expect(room).toHaveBeenCalledWith(35);
    expect(board).toHaveBeenCalledWith(key);
    expect(selectPanel.mock.calls).toEqual([
      ['Friends'],
      ['Nodes'],
      ['Rooms'],
      ['RoomServers'],
      ['Connection'],
    ]);
  });
});
