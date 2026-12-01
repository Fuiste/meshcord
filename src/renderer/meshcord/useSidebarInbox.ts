import { useEffect, useMemo, useReducer } from 'react';

import { touch } from '../../shared/touch';
import { useBoardUnread } from '../components/meshcord/conversationInbox';
import { loadBoardHosts } from '../lib/cascadiaBoardHosts';
import { buildChatDmPeerIndex } from '../lib/chatDmPeerIndex';
import {
  ensureMeshcoreChatLastReadSanitized,
  getSanitizedMeshcoreChatLastRead,
  getSanitizedMeshcoreRoomsLastRead,
  loadMutedViews,
  subscribeMutedViewsChanged,
  subscribePersistedLastRead,
  subscribePersistedRoomsLastRead,
} from '../lib/chatPanelProtocolStorage';
import { computeChannelUnreadCounts, computeDmUnreadCounts } from '../lib/chatUnreadCounts';
import { subscribeMeshcordReadMarks } from '../lib/meshcordReadMarks';
import { meshcoreConfiguredChannelIndexSet } from '../lib/meshcoreConfiguredChatChannels';
import { meshcoreRoomServerIdsFromNodes } from '../lib/meshcoreDbCacheHydration';
import {
  buildMeshcoreRoomMembershipContext,
  isMeshcoreRoomJoined,
} from '../lib/meshcoreRoomMembership';
import { computeRoomUnreadCounts } from '../lib/meshcoreRoomsUnread';
import { isMeshcoreDmExcludedHwModel } from '../lib/meshcoreUtils';
import { chatChannelsFromRuntimeChannels } from '../lib/protocolRuntimeAdapters';
import { MESHCORE_CAPABILITIES } from '../lib/radio/BaseRadioProvider';
import { useIdentityStore } from '../stores/identityStore';
import { useWeatherFilterStore } from '../stores/weatherFilterStore';
import { useWordFilterStore } from '../stores/wordFilterStore';
import type { MeshcordSession } from './session';
import { useMeshcordReadScope } from './useMeshcordReadScope';
import { useMeshcordSelf } from './useMeshcordSelf';

const sum = (m: ReadonlyMap<unknown, number>) => Array.from(m.values()).reduce((a, b) => a + b, 0);
export function useSidebarInbox(session: MeshcordSession) {
  const { runtime, identity, nodes, messages } = session;
  const { ids: ownIds } = useMeshcordSelf(session);
  const readScope = useMeshcordReadScope(identity);
  const [revision, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const update = (protocol: string) => {
      if (protocol === 'meshcore') changed();
    };
    const subs = [
      subscribeMeshcordReadMarks((owner) => {
        if (owner === readScope) changed();
      }),
      subscribePersistedLastRead(update),
      subscribeMutedViewsChanged(update),
      subscribePersistedRoomsLastRead(changed),
      useWordFilterStore.subscribe(changed),
      useWeatherFilterStore.subscribe(changed),
    ];
    return () => {
      subs.forEach((unsubscribe) => {
        unsubscribe();
      });
    };
  }, [readScope]);
  useEffect(() => {
    if (messages.length) ensureMeshcoreChatLastReadSanitized(messages, readScope);
  }, [messages, readScope]);
  const stored = useIdentityStore((s) => (identity ? s.identities[identity] : undefined));
  const [directoryRevision, refreshDirectory] = useReducer((n: number) => n + 1, 0);
  const boards = useMemo(() => {
    touch(directoryRevision);
    touch(stored?.signature);
    return identity ? loadBoardHosts(identity) : [];
  }, [directoryRevision, identity, stored?.signature]);
  const boardUnread = useBoardUnread(identity, boards);
  const channels = useMemo(
    () => chatChannelsFromRuntimeChannels(runtime.channels, MESHCORE_CAPABILITIES),
    [runtime.channels],
  );
  const counts = useMemo(() => {
    touch(revision);
    const watermarks = getSanitizedMeshcoreChatLastRead(messages, readScope),
      roomMarks = getSanitizedMeshcoreRoomsLastRead(messages, readScope);
    const muted = loadMutedViews('meshcore');
    const membership = buildMeshcoreRoomMembershipContext({
      nodes: nodes.values(),
      messages,
      roomsLastRead: roomMarks,
    });
    const joined = meshcoreRoomServerIdsFromNodes(nodes.values());
    for (const message of messages)
      if (message.roomServerId != null) joined.add(message.roomServerId);
    for (const id of joined) if (!isMeshcoreRoomJoined(id, membership)) joined.delete(id);
    const roomUnread = computeRoomUnreadCounts(messages, roomMarks, ownIds, muted, joined);
    const configured = meshcoreConfiguredChannelIndexSet(runtime.channels);
    const channelUnread = computeChannelUnreadCounts(
      messages,
      watermarks,
      ownIds,
      'meshcore',
      undefined,
      { configuredChannelIndices: configured },
    );
    const dmOptions = {
      excludeDmPeer: (peer: number) => isMeshcoreDmExcludedHwModel(nodes.get(peer)?.hw_model),
    };
    const dmUnread = computeDmUnreadCounts(messages, watermarks, ownIds, 'meshcore', dmOptions);
    for (const index of channelUnread.keys())
      if (muted.has('ch:' + String(index))) channelUnread.delete(index);
    for (const id of dmUnread.keys()) if (muted.has('dm:' + String(id))) dmUnread.delete(id);
    const label = (id: number) => ({
      id,
      label: nodes.get(id)?.long_name || nodes.get(id)?.short_name || String(id),
    });
    const dms = [...buildChatDmPeerIndex(messages, ownIds, 'meshcore', dmOptions)]
      .sort((a, b) => b[1].lastMessageAt - a[1].lastMessageAt)
      .map(([id]) => label(id));
    return { channelUnread, dmUnread, roomUnread, dms, rooms: [...joined].map(label) };
  }, [revision, messages, nodes, ownIds, runtime.channels, readScope]);
  const badges = {
    Chat: sum(counts.channelUnread) + sum(counts.dmUnread),
    Rooms: sum(counts.roomUnread),
    Boards: sum(boardUnread),
  };
  return { ...counts, boards, channels, boardUnread, badges, ownIds, refreshDirectory };
}
