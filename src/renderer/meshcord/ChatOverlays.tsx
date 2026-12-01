import { useEffect, useMemo } from 'react';

import { GlobalMessageSearchDialog } from '../components/GlobalMessageSearchDialog';
import { UnifiedInboxDialog } from '../components/UnifiedInboxDialog';
import {
  chatMessageFromSearchHit,
  type GlobalMessageSearchHit,
  isGlobalMessageSearchShortcut,
  type PendingMessageFocus,
} from '../lib/globalMessageSearch';
import { meshcordHistoryOwner } from '../lib/meshcordHistory';
import { isUnifiedInboxShortcut } from '../lib/unifiedInbox';
import type { MeshcordSession } from './session';
import { useMeshcordReadScope } from './useMeshcordReadScope';
import { useMeshcordSelf } from './useMeshcordSelf';

export type ChatOverlay = 'search' | 'inbox' | null;
const protocols = ['meshcore'] as const;

interface Props {
  session: MeshcordSession;
  active: ChatOverlay;
  onChange: (overlay: ChatOverlay) => void;
  onFocusMessage: (focus: PendingMessageFocus) => void;
  onOpenRoom: (peer: number) => void;
}

export default function ChatOverlays({
  session,
  active,
  onChange,
  onFocusMessage,
  onOpenRoom,
}: Props) {
  const { radio, ids } = useMeshcordSelf(session);
  const scope = useMeshcordReadScope(session.identity);
  const ownNodeIdsByProtocol = useMemo(() => ({ meshcore: ids }), [ids]);
  const messagesByProtocol = useMemo(() => ({ meshcore: session.messages }), [session.messages]);
  const platform = window.electronAPI.getPlatform();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat) return;
      const next = isUnifiedInboxShortcut(event, platform)
        ? 'inbox'
        : isGlobalMessageSearchShortcut(event, platform)
          ? 'search'
          : null;
      if (!next) return;
      event.preventDefault();
      onChange(next === active ? null : next);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [active, onChange, platform]);
  const select = (hit: GlobalMessageSearchHit, query?: string) => {
    if (hit.roomServerId != null) {
      onOpenRoom(hit.roomServerId);
      return;
    }
    if (hit.dmPeer !== null) session.openDm(hit.dmPeer);
    else if (hit.channel !== null) session.openChannel(hit.channel);
    else return;
    onFocusMessage({
      protocol: 'meshcore',
      timestamp: hit.timestamp,
      packetId: hit.packetId,
      dbId: hit.dbId,
      reticulumMessageHash: null,
      focusRow: chatMessageFromSearchHit(hit),
      ...(query?.trim() ? { highlightQuery: query.trim() } : {}),
    });
  };
  if (active === 'search')
    return (
      <GlobalMessageSearchDialog
        key={scope}
        open
        onClose={() => {
          onChange(null);
        }}
        onOpenInbox={() => {
          onChange('inbox');
        }}
        enabledProtocols={protocols}
        meshcoreRadioNodeId={meshcordHistoryOwner(scope) ?? radio}
        ownNodeIdsByProtocol={ownNodeIdsByProtocol}
        onSelectHit={select}
      />
    );
  if (active === 'inbox')
    return (
      <UnifiedInboxDialog
        key={scope}
        open
        onClose={() => {
          onChange(null);
        }}
        enabledProtocols={protocols}
        messagesByProtocol={messagesByProtocol}
        ownNodeIdsByProtocol={ownNodeIdsByProtocol}
        onSelectItem={select}
      />
    );
  return null;
}
