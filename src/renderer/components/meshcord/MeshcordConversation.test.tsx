import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { lastReadStorageKey } from '../../lib/chatPanelProtocolStorage';
import type { MeshNode } from '../../lib/types';
import ChatSurface, { type ChatSurfaceProps } from '../ChatSurface';
import { ToastProvider } from '../Toast';

const cedar: MeshNode = {
  node_id: 22,
  long_name: 'Cedar',
  short_name: 'CDR',
  hw_model: '',
  snr: 0,
  battery: 0,
  last_heard: 0,
  latitude: null,
  longitude: null,
};
function makeProps(): ChatSurfaceProps {
  return {
    protocol: 'meshcore',
    identityId: 'meshcore:native-chat-test',
    channels: [
      { index: 0, name: 'Public' },
      { index: 3, name: '#field' },
    ],
    messages: [],
    nodes: new Map([[22, cedar]]),
    myNodeNum: 1,
    ownNodeIds: [1],
    onSend: vi.fn(),
    onResend: vi.fn(),
    onReact: vi.fn(),
    onNodeClick: vi.fn(),
    isConnected: true,
    isActive: true,
  };
}
const view = (p: ChatSurfaceProps) => (
  <ToastProvider>
    <ChatSurface {...p} presentation="conversation" />
  </ToastProvider>
);

describe('meshcord conversation', () => {
  it('switches from a channel to a peer and back without a second navigator or a lost draft', async () => {
    const p = makeProps(),
      user = userEvent.setup();
    const rendered = render(view({ ...p, initialChannelTarget: 3 }));
    expect(await screen.findByRole('heading', { name: 'field' })).toBeInTheDocument();
    expect(screen.queryByTestId('chat-conversation-row')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Public$/ })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Message #field' })).toBeVisible();
    const composer = () => rendered.container.querySelector('textarea')!;
    await user.type(composer(), 'draft for the field');
    rendered.rerender(view({ ...p, initialDmTarget: 22 }));
    expect(await screen.findByRole('heading', { name: 'Cedar' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /DM to Cedar/ })).toBeVisible();
    expect(composer()).toHaveValue('');
    await user.click(screen.getByRole('button', { name: 'Open peer details for Cedar' }));
    expect(p.onNodeClick).toHaveBeenCalledWith(22);
    await user.type(composer(), 'direct check');
    await user.click(screen.getByRole('button', { name: /^DM$/ }));
    expect(p.onSend).toHaveBeenCalledWith('direct check', 3, 22, undefined);
    rendered.rerender(view({ ...p, initialChannelTarget: 3 }));
    expect(await screen.findByRole('heading', { name: 'field' })).toBeInTheDocument();
    expect(composer()).toHaveValue('draft for the field');
  });

  it('exposes message and channel actions inside the current conversation', async () => {
    const p = makeProps(),
      user = userEvent.setup();
    render(
      view({
        ...p,
        initialChannelTarget: 3,
        onClearChannelMessages: vi.fn(),
        onOpenGlobalMessageSearch: vi.fn(),
      }),
    );
    const tools = screen.getByRole('button', { name: 'Conversation tools' });
    expect(screen.queryByRole('button', { name: 'Export chat' })).not.toBeInTheDocument();
    await user.click(tools);
    const exportButton = screen.getByRole('button', { name: 'Export chat' });
    expect(exportButton).toHaveTextContent('Export chat');
    exportButton.focus();
    await user.keyboard('{Escape}');
    expect(tools).toHaveFocus();
    expect(tools).toHaveAttribute('aria-expanded', 'false');
    await user.click(screen.getByRole('button', { name: 'Search messages' }));
    expect(screen.getByLabelText('Search messages...')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Options for.*field/ }));
    expect(screen.getByText(/clear messages/i)).toBeInTheDocument();
  });

  it('retains the watermark of a hidden conversation even when its timeline scrolls', async () => {
    const p = makeProps(),
      timestamp = Date.now();
    localStorage.setItem(
      lastReadStorageKey('meshcore'),
      JSON.stringify({ 'ch:3': timestamp - 10000 }),
    );
    const rendered = render(
      view({
        ...p,
        isActive: false,
        initialChannelTarget: 3,
        messages: [
          {
            sender_id: 22,
            sender_name: 'Cedar',
            payload: 'on the way',
            channel: 3,
            timestamp,
            status: 'acked',
          },
        ],
      }),
    );
    expect(await screen.findByRole('heading', { name: 'field' })).toBeInTheDocument();
    const scroller = rendered.container.querySelector('[data-chat-scroll-root]');
    expect(scroller).toBeInTheDocument();
    fireEvent.scroll(scroller!);
    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem(lastReadStorageKey('meshcore')) ?? '{}')['ch:3']).toBe(
        timestamp - 10000,
      );
    });
  });
});
