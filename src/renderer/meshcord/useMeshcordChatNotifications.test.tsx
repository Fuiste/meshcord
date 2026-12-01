import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { notifyInactiveChat } from '../lib/chatDesktopNotifications';
import { playMessageNotification } from '../lib/chatNotifications';
import type { ChatMessage } from '../lib/types';
import { useMeshcordChatNotifications } from './useMeshcordChatNotifications';

vi.mock('../lib/chatDesktopNotifications', () => ({ notifyInactiveChat: vi.fn() }));
vi.mock('../lib/chatNotifications', () => ({ playMessageNotification: vi.fn() }));
vi.mock('../lib/notificationSoundSettings', () => ({
  loadNotificationSoundSettings: async () => {},
}));
const message: ChatMessage = {
  channel: 0,
  sender_id: 22,
  sender_name: 'Alder',
  timestamp: 123456000,
  payload: 'radio check',
  status: 'acked',
};
function session() {
  return {
    runtime: { selfNodeId: 18, state: { myNodeNum: 18 } },
    identity: 'meshcore:test',
    openDm: vi.fn(),
    openChannel: vi.fn(),
    nodes: new Map(),
    messages: [] as ChatMessage[],
  };
}
describe('meshcord chat notifications', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });
  it('notifies for a newly received message in an inactive window, once, and routes the click to its channel', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    const initial = session();
    const { rerender } = renderHook(
      ({ radio, visible }) => {
        useMeshcordChatNotifications(radio, visible);
      },
      { initialProps: { radio: initial, visible: true } },
    );
    const radio = { ...initial, messages: [message] };
    rerender({ radio, visible: true });
    expect(playMessageNotification).toHaveBeenCalledWith('channel');
    const [notification] = vi.mocked(notifyInactiveChat).mock.calls[0];
    notification.onOpen({ kind: 'chat', protocol: 'meshcore', dmPeer: null, channel: 0 });
    expect(initial.openChannel).toHaveBeenCalledExactlyOnceWith(0);
    rerender({ radio: { ...radio, messages: [{ ...message }] }, visible: false });
    expect(notifyInactiveChat).toHaveBeenCalledTimes(1);
    rerender({ radio: { ...radio, identity: 'meshcore:other' }, visible: false });
    notification.onOpen({ kind: 'chat', protocol: 'meshcore', dmPeer: null, channel: 0 });
    expect(initial.openChannel).toHaveBeenCalledTimes(1);
  });
  it('skips installed history, current foreground chat and muted traffic', () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const radio = session();
    const { rerender } = renderHook(
      ({ rows, visible }) => {
        useMeshcordChatNotifications({ ...radio, messages: rows }, visible);
      },
      {
        initialProps: { rows: [message], visible: false },
      },
    );
    expect(playMessageNotification).not.toHaveBeenCalled();
    const next = { ...message, timestamp: message.timestamp + 1 };
    rerender({ rows: [message, next], visible: true });
    rerender({
      rows: [message, next, { ...message, timestamp: message.timestamp + 2, isHistory: true }],
      visible: false,
    });
    localStorage.setItem('mesh-client:notifMuted', '1');
    rerender({
      rows: [message, next, { ...message, timestamp: message.timestamp + 3 }],
      visible: false,
    });
    expect(playMessageNotification).not.toHaveBeenCalled();
    expect(notifyInactiveChat).not.toHaveBeenCalled();
  });
});
