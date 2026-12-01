import { lazy, useState } from 'react';

import { boardStorageScope } from '../lib/cascadiaBoardHosts';
import { getSanitizedMeshcoreChatLastRead } from '../lib/chatPanelProtocolStorage';
import { isMeshcoreDmExcludedHwModel } from '../lib/meshcoreUtils';
import type { TabSlotId } from '../lib/tabSlotIds';
import { useMeshcordOperatorSettings } from './operatorSettings';
import type { MeshcordSession } from './session';
import { useMeshcordReadScope } from './useMeshcordReadScope';
import { useMeshcordSelf } from './useMeshcordSelf';

const CascadiaBoardPanel = lazy(() => import('../components/CascadiaBoardPanel'));
const FriendsPanel = lazy(() => import('../components/FriendsPanel'));
const RoomServersPanel = lazy(() => import('../components/RoomServersPanel'));
const RoomsPanel = lazy(() => import('../components/RoomsPanel'));

interface Props {
  session: MeshcordSession;
  slot: TabSlotId;
  boardKey: string | null;
  roomPeer: number | null;
  onBoardChange: (publicKey: string | null) => void;
  onDirectoryChange: () => void;
  onRoomChange: (peer: number | null) => void;
  onOpenInfrastructure?: (peer: number) => void;
  visible?: boolean;
  compactMode?: boolean;
  alwaysShowMessageActions?: boolean;
}

export function ConversationRoutes(props: Props) {
  const [boardsVisited, setBoardsVisited] = useState(false);
  if (props.slot === 'Boards' && !boardsVisited) setBoardsVisited(true);
  const [roomsVisited, setRoomsVisited] = useState(false);
  if (props.slot === 'Rooms' && !roomsVisited) setRoomsVisited(true);
  return (
    <>
      {boardsVisited && (
        <div hidden={props.slot !== 'Boards'}>
          <ConversationPanel
            {...props}
            slot="Boards"
            visible={props.slot === 'Boards' && props.visible !== false}
          />
        </div>
      )}
      {roomsVisited && (
        <div className="h-full min-h-0" hidden={props.slot !== 'Rooms'}>
          <RoomsRoute
            key={props.session.identity}
            {...props}
            visible={props.slot === 'Rooms' && props.visible !== false}
          />
        </div>
      )}
      {(props.slot === 'Friends' || props.slot === 'RoomServers') && (
        <ConversationPanel {...props} />
      )}
    </>
  );
}

function ConversationPanel(props: Props) {
  const { session, slot, visible = true } = props;
  const { identity, messages, nodes, operational, runtime } = session;
  const self = useMeshcordSelf(session);
  const readScope = useMeshcordReadScope(identity);
  switch (slot) {
    case 'Boards':
      return (
        <CascadiaBoardPanel
          key={identity}
          identityId={identity}
          connected={operational}
          isActive={visible}
          radioLabel={runtime.selfInfo?.name ?? 'meshcore'}
          request={
            identity && props.boardKey
              ? { identity: boardStorageScope(identity), publicKey: props.boardKey }
              : null
          }
          onActiveHostChange={props.onBoardChange}
          onDirectoryChange={props.onDirectoryChange}
          importContact={runtime.importContactFromQr}
          onOpenConnection={() => {
            session.navigate('Connection');
          }}
          onOpenDm={session.openDm}
        />
      );
    case 'Friends':
      return (
        <FriendsPanel
          protocol="meshcore"
          identityId={identity}
          messages={messages}
          nodes={nodes}
          ownNodeIds={self.ids}
          persistedLastRead={getSanitizedMeshcoreChatLastRead(messages, readScope)}
          excludeDmPeer={(peer) => isMeshcoreDmExcludedHwModel(nodes.get(peer)?.hw_model)}
          onOpenDm={session.openDm}
          isActive={visible}
        />
      );
    case 'RoomServers':
      return (
        <RoomServersPanel
          readScope={readScope}
          nodes={nodes}
          messages={messages}
          onOpenRoom={session.openRoom}
          onToggleFavorite={runtime.setNodeFavorited}
          isActive={visible}
        />
      );
    default:
      return null;
  }
}

function RoomsRoute(props: Props) {
  const { session, visible = true } = props;
  const { nodes, messages, operational, runtime } = session;
  const settings = useMeshcordOperatorSettings();
  const readScope = useMeshcordReadScope(session.identity);
  const [consumedPeer, setConsumedPeer] = useState<number | null>(null);
  return (
    <RoomsPanel
      key={readScope}
      readScope={readScope}
      nodes={nodes}
      messages={messages}
      myNodeNum={runtime.selfNodeId}
      isConnected={operational}
      connectionType={runtime.state.connectionType}
      isActive={visible}
      initialRoomTarget={props.roomPeer === consumedPeer ? null : props.roomPeer}
      onInitialRoomConsumed={() => {
        setConsumedPeer(props.roomPeer);
      }}
      onSelectedRoomChange={(peer) => {
        setConsumedPeer(peer);
        props.onRoomChange(peer);
      }}
      onSyncRadioChats={runtime.syncRadioChats}
      onLoginRoom={runtime.loginRoom}
      onLoginAllSaved={runtime.loginAllSavedRooms}
      onCancelRoomLogin={runtime.cancelRoomLogin}
      onLeaveRoom={runtime.leaveRoom}
      onSendRoomPost={runtime.sendRoomPost}
      onSendRoomAdminCli={runtime.sendRoomAdminCliCommand}
      onOpenRepeaterOps={
        props.onOpenInfrastructure ??
        (() => {
          session.navigate('Modules');
        })
      }
      onOpenRoomServers={() => {
        session.navigate('RoomServers');
      }}
      onMessageNode={session.openDm}
      onToggleFavorite={runtime.setNodeFavorited}
      compactMode={props.compactMode ?? settings.compactMode}
      alwaysShowMessageActions={props.alwaysShowMessageActions ?? settings.alwaysShowMessageActions}
    />
  );
}
