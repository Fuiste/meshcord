import { useEffect, useRef } from 'react';

import { isAppWindowInactive } from '../lib/appWindowActivity';
import { notifyInactiveChat } from '../lib/chatDesktopNotifications';
import {
  CHAT_NOTIF_MUTED_STORAGE_KEY,
  resolveInactiveChatNotification,
} from '../lib/chatInactiveNotifications';
import { playMessageNotification } from '../lib/chatNotifications';
import { loadMutedViews } from '../lib/chatPanelProtocolStorage';
import { isMeshcoreDmExcludedHwModel } from '../lib/meshcoreUtils';
import { loadNotificationSoundSettings } from '../lib/notificationSoundSettings';
import type { ChatMessage } from '../lib/types';
import type { MeshcordSession } from './session';
import { useMeshcordReadScope } from './useMeshcordReadScope';
import { type MeshcordRadioContext, useMeshcordSelf } from './useMeshcordSelf';

function receiveKey(message: ChatMessage): string {
  return (
    message.storeId ??
    JSON.stringify([
      message.timestamp,
      message.sender_id,
      message.channel,
      message.to,
      message.roomServerId,
      message.payload,
    ])
  );
}

type NotificationSession = MeshcordRadioContext &
  Pick<MeshcordSession, 'messages' | 'nodes' | 'openDm' | 'openChannel'>;

export function useMeshcordChatNotifications(session: NotificationSession, chatVisible: boolean) {
  const self = useMeshcordSelf(session);
  const { identity, messages, nodes, openDm, openChannel } = session;
  const scope = useMeshcordReadScope(identity);
  const binding = JSON.stringify([identity, scope]);
  const previous = useRef<{
    binding: string;
    rows: readonly ChatMessage[];
    keys: Set<string>;
  } | null>(null);
  const currentIdentity = useRef(binding);
  useEffect(() => {
    currentIdentity.current = binding;
  }, [binding]);
  useEffect(() => {
    void loadNotificationSoundSettings().catch((error: unknown) => {
      console.warn('mcL0330 [meshcord] notification sounds hydrate failed', error);
    });
  }, []);
  useEffect(() => {
    const prior = previous.current;
    if (prior?.binding === binding && prior.rows === messages) return;
    const keys = new Set(messages.map(receiveKey));
    previous.current = { binding, rows: messages, keys };
    const inactive = isAppWindowInactive();
    if (!identity || prior?.binding !== binding || (chatVisible && !inactive)) return;
    const incoming = messages.filter((row) => !prior.keys.has(receiveKey(row)));
    if (incoming.length === 0) return;
    const notification = resolveInactiveChatNotification({
      newMessages: incoming,
      allMessages: messages,
      protocol: 'meshcore',
      ownNodeIds: self.ids,
      ownSenderId: self.radio,
      notifGloballyMuted: localStorage.getItem(CHAT_NOTIF_MUTED_STORAGE_KEY) === '1',
      mutedViews: loadMutedViews('meshcore'),
      dmOptions: {
        excludeDmPeer: (peer) => isMeshcoreDmExcludedHwModel(nodes.get(peer)?.hw_model),
      },
    });
    if (!notification) return;
    playMessageNotification(notification.type);
    if (inactive)
      notifyInactiveChat({
        protocol: 'meshcore',
        notification,
        onOpen: (target) => {
          if (currentIdentity.current !== binding || target.kind !== 'chat') return;
          if (target.dmPeer !== null) openDm(target.dmPeer);
          else if (target.channel !== null) openChannel(target.channel);
        },
      });
  }, [binding, identity, messages, nodes, chatVisible, self, openDm, openChannel]);
}
