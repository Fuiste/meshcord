import './workspace.css';

import { useAtom, useAtomValue } from '@effect/atom-react';
import { Atom } from 'effect/reactivity';
import {
  AtSign,
  BookOpen,
  ChevronDown,
  Hash,
  Map as MapIcon,
  Menu,
  MessagesSquare,
  Network,
  PanelsTopLeft,
  RadioTower,
  Search,
} from 'lucide-react-motion';
import { type ReactNode, useId, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import { useChatOrder } from '@/renderer/hooks/useChatOrder';
import { useConversationPins } from '@/renderer/hooks/useConversationPins';
import { type BoardHost, boardNodeId } from '@/renderer/lib/cascadiaBoardHosts';
import { hasBoardContact } from '@/renderer/lib/cascadiaBoardSource';
import { formatBadgeCount, navBadgeAriaLabel, type NavBadgeCounts } from '@/renderer/lib/navBadges';
import type { NavSectionId } from '@/renderer/lib/navSections';
import type { TabSlotId } from '@/renderer/lib/tabSlotIds';
import { useNodeStore } from '@/renderer/stores/nodeStore';

import { inboxRows } from './conversationInbox';
import {
  conversationSelection,
  showArchivedConversations,
  workspaceDestination,
} from './conversationSelection';

export interface ConversationItem {
  id: number;
  label: string;
}

interface NavigationProps {
  section: NavSectionId | undefined;
  badgeCounts: NavBadgeCounts;
  compact: boolean;
  sidebarOpen: boolean;
  launcherOpen: boolean;
  utilities?: ReactNode;
  selectSection: (section: NavSectionId) => void;
  showTools: () => void;
  toggleSidebar: () => void;
}

export function MeshcordNavigation(props: NavigationProps) {
  const { t } = useTranslation();
  const selected = props.section === 'boards' ? 'chat' : props.section;
  const chatCount =
    (props.badgeCounts.Chat ?? 0) +
    (props.badgeCounts.Rooms ?? 0) +
    (props.badgeCounts.Boards ?? 0) +
    (props.badgeCounts.Friends ?? 0);
  return (
    <header className="meshcord-bar">
      <h1 className="meshcord-wordmark">
        <RadioTower aria-hidden size={19} />
        <span>{t('app.title')}</span>
      </h1>
      <nav className="meshcord-modes" aria-label={t('aria.applicationPanels')}>
        {(
          [
            ['chat', t('tabs.chat'), MessagesSquare],
            ['network', t('tabs.network'), Network],
            ['map', t('tabs.map'), MapIcon],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            data-nav-section={id}
            aria-current={selected === id ? 'page' : undefined}
            aria-label={navBadgeAriaLabel(
              t,
              label,
              id === 'chat' && chatCount > 0 ? { count: chatCount, tone: 'unread' } : null,
            )}
            onClick={() => {
              props.selectSection(id);
            }}
          >
            <Icon size={15} aria-hidden />
            {label}
            {id === 'chat' && chatCount > 0 && (
              <span className="meshcord-count">{formatBadgeCount(chatCount)}</span>
            )}
          </button>
        ))}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={props.launcherOpen}
          onClick={props.showTools}
        >
          <PanelsTopLeft size={15} aria-hidden />
          {t('meshcord.allTools')}
        </button>
        {window.meshcord?.openStation && (
          <button
            type="button"
            onClick={() => {
              void window.meshcord.openStation();
            }}
          >
            <RadioTower size={15} aria-hidden />
            {t('meshcord.stationChat', { defaultValue: 'station chat' })}
          </button>
        )}
      </nav>
      {props.utilities && <div className="meshcord-utilities">{props.utilities}</div>}
      {props.compact && (
        <button
          type="button"
          className="meshcord-menu"
          onClick={props.toggleSidebar}
          aria-expanded={props.sidebarOpen}
          aria-controls="meshcord-conversations"
          aria-label={t('meshcord.conversations')}
        >
          <Menu size={18} aria-hidden />
        </button>
      )}
    </header>
  );
}

interface SidebarProps {
  identity: string | null;
  chatActive: boolean;
  roomsActive?: boolean;
  activeBoardKey?: string | null;
  orderScope?: string | null;
  channelUnread?: ReadonlyMap<number, number>;
  dmUnread?: ReadonlyMap<number, number>;
  roomUnread?: ReadonlyMap<number, number>;
  boardUnread?: ReadonlyMap<string, number>;
  compact: boolean;
  channels: readonly { index: number; name: string }[];
  dms: readonly ConversationItem[];
  rooms: readonly ConversationItem[];
  boards: readonly BoardHost[];
  pins: readonly { tabIndex: number; label: string; shortcut: string }[];
  radioLabel: string;
  radioStatus: string;
  incidentCount: number;
  selectChannel: (index: number) => void;
  selectDm: (peer: number) => void;
  selectRoom: (peer: number) => void;
  selectBoard: (publicKey: string) => void;
  selectPanel: (slot: TabSlotId) => void;
  selectPin: (tabIndex: number) => void;
  showTools: () => void;
}

const noUnread = new Map<number, number>();

type GroupName = 'channels' | 'dms' | 'rooms' | 'boards';

// Keep folds when the compact drawer unmounts between visits.
const groupExpanded = Atom.family<GroupName, Atom.Writable<boolean>>(() =>
  Atom.keepAlive(Atom.make(true)),
);

function ConversationGroup({
  name,
  title,
  unread,
  children,
}: {
  name: GroupName;
  title: string;
  unread: number;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useAtom(groupExpanded(name));
  const contents = useId();
  const showCount = !expanded && unread > 0;
  return (
    <section>
      <h2>
        <button
          className="meshcord-group-toggle"
          type="button"
          aria-expanded={expanded}
          aria-controls={contents}
          aria-label={showCount ? t('aria.tabWithUnread', { label: title, count: unread }) : title}
          onClick={() => {
            setExpanded(!expanded);
          }}
        >
          <ChevronDown size={13} aria-hidden />
          <span>{title}</span>
          {showCount && (
            <span className="meshcord-count" aria-hidden>
              {formatBadgeCount(unread)}
            </span>
          )}
        </button>
      </h2>
      <div id={contents} className="meshcord-group-content" hidden={!expanded}>
        {children}
      </div>
    </section>
  );
}

function ConversationButton({
  icon,
  label,
  unread = 0,
  current,
  onSelect,
}: {
  icon: ReactNode;
  label: string;
  unread?: number;
  current?: boolean;
  onSelect: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="meshcord-conversation"
      data-unread={unread > 0 || undefined}
      title={label}
      aria-current={current ? 'page' : undefined}
      aria-label={unread > 0 ? t('aria.tabWithUnread', { label, count: unread }) : label}
      onClick={onSelect}
    >
      {icon}
      <span className="meshcord-conversation-name">{label}</span>
      {unread > 0 && (
        <span className="meshcord-count" aria-hidden>
          {formatBadgeCount(unread)}
        </span>
      )}
    </button>
  );
}

export function MeshcordSidebar(props: SidebarProps) {
  const selected = useAtomValue(conversationSelection(props.chatActive ? props.identity : null));
  const destination = useAtomValue(workspaceDestination(props.roomsActive ? props.identity : null));
  const [showArchived, setShowArchived] = useAtom(showArchivedConversations(props.identity));
  const pins = useConversationPins('meshcore', props.identity);
  const nodeRecords = useNodeStore((state) =>
    props.identity ? state.nodes[props.identity] : undefined,
  );
  const boardPeers = useMemo(() => {
    const peers = new Map<number, string>();
    if (props.identity && nodeRecords)
      for (const board of props.boards) {
        if (board.adapterId === 'dm' && hasBoardContact(props.identity, board))
          peers.set(boardNodeId(board), board.publicKey);
      }
    return peers;
  }, [nodeRecords, props.boards, props.identity]);
  const channels = props.channels.map(({ index, name }) => ({
    id: index,
    label: name.replace(/^#/, '') || String(index),
  }));
  const dms = props.dms.filter((dm) => !boardPeers.has(dm.id));
  const channelOrder = useChatOrder(
    props.orderScope ? props.orderScope + ':channels' : null,
    channels.map((ch) => ({ id: String(ch.id), name: ch.label })),
  );
  const dmOrder = useChatOrder(
    props.orderScope ? props.orderScope + ':dms' : null,
    dms.map((dm) => ({ id: String(dm.id), name: dm.label })),
  );
  const channelRows = inboxRows(
    channels,
    channelOrder.ids,
    'ch',
    props.channelUnread ?? noUnread,
    selected?.kind === 'channel' ? selected.id : null,
    pins.pinnedOrder,
    pins.archivedOrder,
    showArchived,
  );
  const dmRows = inboxRows(
    dms,
    dmOrder.ids,
    'dm',
    props.dmUnread ?? noUnread,
    selected?.kind === 'dm' ? selected.id : null,
    pins.pinnedOrder,
    pins.archivedOrder,
    showArchived,
  );
  const boardRows = props.boards.map((board) => {
    const peer = boardNodeId(board);
    const direct = boardPeers.get(peer) === board.publicKey;
    const unread = direct ? props.dmUnread?.get(peer) : props.boardUnread?.get(board.publicKey);
    return { board, peer, direct, unread: unread ?? 0 };
  });
  const { t } = useTranslation();
  return (
    <aside
      id="meshcord-conversations"
      className={'meshcord-sidebar' + (props.compact ? ' meshcord-sidebar-compact' : '')}
      aria-label={t('meshcord.conversations')}
    >
      <button className="meshcord-search" type="button" onClick={props.showTools}>
        <Search aria-hidden size={15} />
        {t('meshcord.jump')}
      </button>
      <div className="meshcord-list">
        <ConversationGroup
          name="channels"
          title={t('chatPanel.channels')}
          unread={channelRows.reduce((sum, row) => sum + row.unread, 0)}
        >
          {channelRows.map((ch) => (
            <ConversationButton
              key={ch.id}
              {...ch}
              icon={<Hash size={14} aria-hidden />}
              onSelect={() => {
                props.selectChannel(ch.id);
              }}
            />
          ))}
          {!props.channels.length && (
            <button
              type="button"
              onClick={() => {
                props.selectPanel('Radio');
              }}
            >
              {t('tabs.radio')}
            </button>
          )}
        </ConversationGroup>
        <ConversationGroup
          name="dms"
          title={t('chatPanel.dmSwitcher.listLabel')}
          unread={dmRows.reduce((sum, row) => sum + row.unread, 0)}
        >
          {dmRows.map((dm) => (
            <ConversationButton
              key={dm.id}
              {...dm}
              icon={<AtSign size={14} aria-hidden />}
              onSelect={() => {
                props.selectDm(dm.id);
              }}
            />
          ))}
          <div className="meshcord-directory-actions">
            <button
              type="button"
              aria-label={t('tabs.friends')}
              onClick={() => {
                props.selectPanel('Friends');
              }}
            >
              {t('tabs.friends')}
            </button>
            <button
              type="button"
              onClick={() => {
                props.selectPanel('Nodes');
              }}
            >
              {t('tabs.contacts')}
            </button>
            {pins.archived.size > 0 && (
              <button
                type="button"
                aria-pressed={showArchived}
                onClick={() => {
                  setShowArchived(!showArchived);
                }}
              >
                {showArchived
                  ? t('chatPanel.hideArchivedConversations')
                  : t('chatPanel.showArchivedConversations', { count: pins.archived.size })}
              </button>
            )}
          </div>
        </ConversationGroup>
        <ConversationGroup
          name="rooms"
          title={t('tabs.rooms')}
          unread={props.rooms.reduce((sum, room) => sum + (props.roomUnread?.get(room.id) ?? 0), 0)}
        >
          {props.rooms.map((room) => (
            <ConversationButton
              key={room.id}
              label={room.label}
              unread={props.roomUnread?.get(room.id)}
              current={destination?.kind === 'room' && destination.id === room.id}
              icon={<MessagesSquare size={14} aria-hidden />}
              onSelect={() => {
                props.selectRoom(room.id);
              }}
            />
          ))}
          <div className="meshcord-directory-actions">
            <button
              type="button"
              aria-label={t('roomServers.openAria', { name: t('tabs.rooms') })}
              onClick={() => {
                props.selectPanel('Rooms');
              }}
            >
              {t('roomServers.openAria', { name: t('tabs.rooms') })}
            </button>
            <button
              type="button"
              onClick={() => {
                props.selectPanel('RoomServers');
              }}
            >
              {t('tabs.roomServers')}
            </button>
          </div>
        </ConversationGroup>
        <ConversationGroup
          name="boards"
          title={t('tabs.boards')}
          unread={boardRows.reduce((sum, row) => sum + row.unread, 0)}
        >
          {boardRows.map(({ board, peer, direct, unread }) => (
            <ConversationButton
              key={board.publicKey}
              label={board.name}
              unread={unread}
              current={
                props.activeBoardKey === board.publicKey ||
                (direct && selected?.kind === 'dm' && selected.id === peer)
              }
              icon={<BookOpen size={14} aria-hidden />}
              onSelect={() => {
                if (direct) props.selectDm(peer);
                else props.selectBoard(board.publicKey);
              }}
            />
          ))}
          <div className="meshcord-directory-actions">
            <button
              type="button"
              onClick={() => {
                props.selectPanel('Boards');
              }}
            >
              {t('meshcord.boardDirectory')}
            </button>
          </div>
        </ConversationGroup>
        {props.pins.length > 0 && (
          <section>
            <h2>{t('meshcord.pinnedTools')}</h2>
            {props.pins.map((pin) => (
              <button
                type="button"
                key={pin.tabIndex}
                title={pin.shortcut}
                onClick={() => {
                  props.selectPin(pin.tabIndex);
                }}
              >
                {pin.label}
              </button>
            ))}
          </section>
        )}
      </div>
      <div className="meshcord-footer">
        <button
          type="button"
          onClick={() => {
            props.selectPanel('Incident');
          }}
        >
          {t('tabs.incident')}
          {props.incidentCount > 0 && (
            <span className="meshcord-count">{formatBadgeCount(props.incidentCount)}</span>
          )}
        </button>
        <button
          type="button"
          aria-label={(props.radioLabel || 'meshcore') + ' ' + props.radioStatus}
          onClick={() => {
            props.selectPanel('Connection');
          }}
        >
          <RadioTower size={18} aria-hidden />
          <span>
            <strong>{props.radioLabel || 'meshcore'}</strong>
            <small>{props.radioStatus}</small>
          </span>
        </button>
      </div>
    </aside>
  );
}
