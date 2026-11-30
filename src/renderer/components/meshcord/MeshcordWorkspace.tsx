import './workspace.css';

import { useAtomValue } from '@effect/atom-react';
import {
  AtSign,
  BookOpen,
  Hash,
  Map,
  Menu,
  MessagesSquare,
  Network,
  PanelsTopLeft,
  RadioTower,
  Search,
} from 'lucide-react-motion';
import { useTranslation } from 'react-i18next';

import type { BoardHost } from '@/renderer/lib/cascadiaBoardHosts';
import { formatBadgeCount, navBadgeAriaLabel, type NavBadgeCounts } from '@/renderer/lib/navBadges';
import type { NavSectionId } from '@/renderer/lib/navSections';
import type { TabSlotId } from '@/renderer/lib/tabSlotIds';

import { conversationSelection } from './conversationSelection';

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
    (props.badgeCounts.Friends ?? 0);
  return (
    <header className="meshcord-bar">
      <h1 className="meshcord-wordmark">
        <RadioTower aria-hidden size={19} />
        {t('app.title')}
      </h1>
      <nav className="meshcord-modes" aria-label={t('aria.applicationPanels')}>
        {(
          [
            ['chat', t('tabs.chat'), MessagesSquare],
            ['network', t('tabs.network'), Network],
            ['map', t('tabs.map'), Map],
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
      </nav>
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

export function MeshcordSidebar(props: SidebarProps) {
  const selected = useAtomValue(conversationSelection(props.chatActive ? props.identity : null));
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
        <section>
          <h2>{t('chatPanel.channels')}</h2>
          {props.channels.map((ch) => (
            <button
              type="button"
              key={ch.index}
              aria-current={
                selected?.kind === 'channel' && selected.id === ch.index ? 'page' : undefined
              }
              onClick={() => {
                props.selectChannel(ch.index);
              }}
            >
              <Hash size={14} aria-hidden />
              <span>{ch.name.replace(/^#/, '') || String(ch.index)}</span>
            </button>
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
        </section>
        <section>
          <h2>{t('chatPanel.dmSwitcher.listLabel')}</h2>
          {props.dms.map((dm) => (
            <button
              type="button"
              key={dm.id}
              aria-current={selected?.kind === 'dm' && selected.id === dm.id ? 'page' : undefined}
              onClick={() => {
                props.selectDm(dm.id);
              }}
            >
              <AtSign size={14} aria-hidden />
              <span>{dm.label}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              props.selectPanel('Nodes');
            }}
          >
            {t('tabs.contacts')}
          </button>
        </section>
        <section>
          <h2>{t('tabs.rooms')}</h2>
          {props.rooms.map((room) => (
            <button
              type="button"
              key={room.id}
              onClick={() => {
                props.selectRoom(room.id);
              }}
            >
              <MessagesSquare size={14} aria-hidden />
              <span>{room.label}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              props.selectPanel('RoomServers');
            }}
          >
            {t('tabs.roomServers')}
          </button>
        </section>
        <section>
          <h2>{t('tabs.boards')}</h2>
          {props.boards.map((board) => (
            <button
              type="button"
              key={board.publicKey}
              onClick={() => {
                props.selectBoard(board.publicKey);
              }}
            >
              <BookOpen size={14} aria-hidden />
              <span>{board.name}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              props.selectPanel('Boards');
            }}
          >
            {t('meshcord.boardDirectory')}
          </button>
        </section>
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
