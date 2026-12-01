import { useAtom } from '@effect/atom-react';
import { Atom } from 'effect/reactivity';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RadioChatSyncButton } from '../components/chat/RadioChatSyncButton';
import ErrorBoundary from '../components/ErrorBoundary';
import { GlobalInstantTooltip } from '../components/GlobalInstantTooltip';
import LanguageSelector from '../components/LanguageSelector';
import {
  type ConversationSelection,
  workspaceDestination,
} from '../components/meshcord/conversationSelection';
import { MeshcordOnboarding } from '../components/meshcord/MeshcordOnboarding';
import { MeshcordNavigation, MeshcordSidebar } from '../components/meshcord/MeshcordWorkspace';
import { MeshcoreFloodAdvertHeaderButton } from '../components/MeshcoreFloodAdvertHeaderButton';
import { QuitButton } from '../components/shell/QuitButton';
import { SectionHeader } from '../components/shell/SectionHeader';
import { ToastProvider } from '../components/Toast';
import { useFirstRunWizardLauncher } from '../hooks/useFirstRunWizardLauncher';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { usePanelLauncherShortcuts } from '../hooks/usePanelLauncherShortcuts';
import {
  type PendingSettingAnchor,
  usePendingSettingAnchor,
} from '../hooks/usePendingSettingAnchor';
import { useProtocolRfAutoConnect } from '../hooks/useProtocolRfAutoConnect';
import { useRendererHeartbeat } from '../hooks/useRendererHeartbeat';
import { useSerialServiceListeners } from '../hooks/useSerialServiceListeners';
import { useSpellcheckReplaceSync } from '../hooks/useSpellcheckReplaceSync';
import { announce } from '../lib/a11yAnnouncer';
import { computeTabMappings } from '../lib/appTabMappings';
import { SHELL_COMPACT_QUERY } from '../lib/bottomNav';
import { loadActiveBoardKey, saveActiveBoardKey } from '../lib/cascadiaBoardHosts';
import type { PendingMessageFocus } from '../lib/globalMessageSearch';
import {
  computeNavSections,
  findNavSectionForTab,
  findTabIndexForSlot,
  NAV_SECTION_LABEL_KEYS,
} from '../lib/navSections';
import { type OpenSettingRequest, subscribeOpenSettingRequests } from '../lib/openSettingRequest';
import {
  formatShortcut,
  readLauncherPins,
  toggleLauncherPin,
  writeLauncherPins,
} from '../lib/panelLauncher';
import { MESHCORE_CAPABILITIES } from '../lib/radio/BaseRadioProvider';
import { TAB_SLOT_IDS, type TabSlotId } from '../lib/tabSlotIds';
import { setVisibleMeshProtocol } from '../lib/visibleMeshProtocolStore';
import { useFirstRunWizardStore } from '../stores/firstRunWizardStore';
import { incidentTabBadgeCount, useIncidentStore } from '../stores/incidentStore';
import type { ChatOverlay } from './ChatOverlays';
import { DesktopSession } from './DesktopSession';
import { DiagnosticsRoutes } from './DiagnosticsRoutes';
import { MeshcordOperations } from './MeshcordOperations';
import { type ContactSelection, NetworkRoutes } from './NetworkRoutes';
import type { MeshcordSession } from './session';
import { useMeshcordChatNotifications } from './useMeshcordChatNotifications';
import { useRadioData } from './useRadioData';
import { useSidebarInbox } from './useSidebarInbox';
import { WorkspaceStatus } from './WorkspaceStatus';

const OperatorRoutes = lazy(() =>
  import('./OperatorRoutes').then((m) => ({ default: m.OperatorRoutes })),
);
const LogPanel = lazy(() => import('../components/LogPanel'));
const ChatOverlays = lazy(() => import('./ChatOverlays'));
const ChatRoute = lazy(() => import('./ChatRoute'));
const WorkspaceLauncher = lazy(() => import('./WorkspaceLauncher'));
const ConversationRoutes = lazy(() =>
  import('./ConversationRoutes').then((m) => ({ default: m.ConversationRoutes })),
);
const DeviceRoutes = lazy(() =>
  import('./DeviceRoutes').then((m) => ({ default: m.DeviceRoutes })),
);
const deviceTools = new Set<TabSlotId>([
  'Connection',
  'Radio',
  'Modules',
  'Admin',
  'Security',
  'Telemetry',
]);
const diagnosticTools = new Set<TabSlotId>(['Diagnostics', 'Stats', 'Sniffer', 'RF', 'Graph']);
const operatorTools = new Set<TabSlotId>([
  'TeamContacts',
  'TeamRoster',
  'TAK',
  'ScheduledBroadcasts',
  'Incident',
  'App',
]);
const currentTool = Atom.make<TabSlotId | null>(null);

export default function MeshcordApp() {
  return (
    <ToastProvider>
      <Workspace />
    </ToastProvider>
  );
}
function Workspace() {
  const { t } = useTranslation();
  const data = useRadioData();
  const { identity, runtime } = data;
  const [destination, saveDestination] = useAtom(workspaceDestination(identity));
  const [tool, setTool] = useAtom(currentTool);
  const conversationSlot =
    destination?.kind === 'board' ? 'Boards' : destination?.kind === 'room' ? 'Rooms' : 'Chat';
  const slot = tool ?? conversationSlot;
  const [drawer, setDrawer] = useState(false),
    [launcher, setLauncher] = useState(false);
  const [contact, setContact] = useState<ContactSelection | null>(null);
  const [target, setTarget] = useState<ConversationSelection | null>(null),
    [focus, setFocus] = useState<PendingMessageFocus | null>(null);
  const [overlay, setOverlay] = useState<ChatOverlay>(null);
  const [infra, setInfra] = useState<number | null>(null);
  const [board, setBoard] = useState<{ identity: string; key: string | null } | null>(null);
  // Discard unconsumed UI requests when a different companion takes the session.
  const [requestIdentity, setRequestIdentity] = useState(identity);
  if (requestIdentity !== identity) {
    setRequestIdentity(identity);
    setTarget(null);
    setFocus(null);
    setInfra(null);
    setOverlay(null);
    setContact(null);
  }
  const [logVisible, setLogVisible] = useState(
    () => localStorage.getItem('mesh-client:logPanelVisible') === 'true',
  );
  const changeLog = (value: boolean) => {
    setLogVisible(value);
    localStorage.setItem('mesh-client:logPanelVisible', String(value));
  };
  const [pins, setPins] = useState(readLauncherPins);
  const compact = useMediaQuery(SHELL_COMPACT_QUERY);
  const [offline, setOffline] = useState(false);
  const onboarding = useFirstRunWizardStore((s) => s.pickerOpen);
  const wizardStatus = useFirstRunWizardStore((s) => s.status);
  useFirstRunWizardLauncher();
  useRendererHeartbeat();
  useSerialServiceListeners();
  useSpellcheckReplaceSync();
  useEffect(() => {
    setVisibleMeshProtocol('meshcore');
  }, []);
  const { connectAutomatic } = runtime;
  const reconnect = useCallback(
    (
      type: 'ble' | 'serial' | 'http' | 'tcp' | 'udp',
      host?: string,
      port?: string | null,
      peer?: string,
    ) => {
      if (type === 'udp') return Promise.reject(new Error('unsupported meshcore transport'));
      return connectAutomatic(type === 'tcp' ? 'http' : type, host, port, peer);
    },
    [connectAutomatic],
  );
  useProtocolRfAutoConnect({
    protocol: 'meshcore',
    state: runtime.state,
    connectAutomatic: reconnect,
    enabled: !offline && !onboarding && wizardStatus !== 'pending',
  });
  const navigate = useCallback(
    (next: TabSlotId) => {
      setDrawer(false);
      setLauncher(false);
      setContact(null);
      setOverlay(null);
      if (next === 'Chat' || next === 'Boards' || next === 'Rooms') {
        if (next === 'Boards') saveDestination({ kind: 'board' });
        else if (next === 'Chat') saveDestination({ kind: 'chat' });
        else if (destination?.kind !== 'room') saveDestination({ kind: 'room', id: null });
        setTool(null);
      } else setTool(next);
    },
    [saveDestination, setTool, destination],
  );
  const openConversation = (selection: ConversationSelection) => {
    setTarget(selection);
    navigate('Chat');
  };
  const openRoom = (id: number) => {
    navigate('Rooms');
    saveDestination({ kind: 'room', id });
  };
  const openBoard = (key: string) => {
    if (identity) {
      saveActiveBoardKey(identity, key);
      setBoard({ identity, key });
    }
    navigate('Boards');
  };
  const boardKey = identity
    ? board?.identity === identity
      ? board.key
      : loadActiveBoardKey(identity)
    : null;
  const updateBoard = useCallback(
    (key: string | null) => {
      if (identity)
        setBoard((prev) =>
          prev?.identity === identity && prev.key === key ? prev : { identity, key },
        );
    },
    [identity],
  );
  const updateRoom = useCallback(
    (id: number | null) => {
      saveDestination({ kind: 'room', id });
    },
    [saveDestination],
  );
  const session: MeshcordSession = {
    ...data,
    navigate,
    openDm: (id) => {
      openConversation({ kind: 'dm', id });
    },
    openChannel: (id) => {
      openConversation({ kind: 'channel', id });
    },
    openNode: (id) => {
      setContact({ id, identity });
    },
    openRoom,
  };
  const inbox = useSidebarInbox(session);
  const incidents = useIncidentStore(incidentTabBadgeCount);
  const badges = { ...inbox.badges, Incident: incidents };
  useEffect(() => {
    window.electronAPI.setTrayUnread(badges.Chat + badges.Rooms + badges.Boards);
  }, [badges.Chat, badges.Rooms, badges.Boards]);
  const mappings = useMemo(() => computeTabMappings(t, 'meshcore', MESHCORE_CAPABILITIES), [t]);
  const sections = useMemo(() => computeNavSections(mappings, MESHCORE_CAPABILITIES), [mappings]);
  const tab = findTabIndexForSlot(mappings, slot),
    section = findNavSectionForTab(sections, tab);
  const selectTab = (index: number) => {
    const target = TAB_SLOT_IDS[mappings.tabIndexToPanelIndex[index]];
    if (target) navigate(target);
  };
  const visible = !onboarding && !launcher && !overlay && !contact && (!compact || !drawer);
  useMeshcordChatNotifications(session, slot === 'Chat' && visible);
  const platform = window.electronAPI.getPlatform();
  usePanelLauncherShortcuts({
    platform,
    onToggleLauncher: () => {
      setLauncher((v) => !v);
    },
    onPinnedShortcut: (index) => {
      if (pins[index]) navigate(pins[index]);
    },
  });
  const [anchor, setAnchor] = useState<PendingSettingAnchor | null>(null);
  const openSetting = useCallback(
    (item: OpenSettingRequest) => {
      navigate(item.slot);
      setAnchor({ id: item.id, panelIndex: TAB_SLOT_IDS.indexOf(item.slot) });
    },
    [navigate],
  );
  useEffect(() => subscribeOpenSettingRequests(openSetting), [openSetting]);
  usePendingSettingAnchor({
    anchor,
    onRevealed: (id) => {
      announce(t('settingsSearch.jumpedTo', { label: id }));
    },
    onTimedOut: () => {
      announce(t('settingsSearch.openedPanel', { panel: slot }));
    },
    onCleared: () => {
      setAnchor(null);
    },
  });
  const chatActive = slot === 'Chat';
  const selectMode = (id: string) => {
    if (id === 'network') navigate('Nodes');
    else if (id === 'map') navigate('Map');
    else if (tool) {
      setTool(null);
      setContact(null);
      setLauncher(false);
      setDrawer(false);
    } else navigate('Chat');
  };
  const [visitedChat, setVisitedChat] = useState(false);
  if (chatActive && !visitedChat) setVisitedChat(true);
  return (
    <>
      <GlobalInstantTooltip />
      <DesktopSession session={session} />
      <MeshcordOperations session={session} />
      <div id="app-announcer" className="sr-only" aria-live="assertive" aria-atomic="true" />
      <div id="app-announcer-polite" className="sr-only" aria-live="polite" aria-atomic="true" />
      {onboarding && (
        <MeshcordOnboarding
          onImported={async () => {
            inbox.refreshDirectory();
            await data.refreshAllFromDb();
          }}
          chooseRadio={() => {
            useFirstRunWizardStore.getState().skip();
            navigate('Connection');
          }}
          openOffline={() => {
            setOffline(true);
            useFirstRunWizardStore.getState().skip();
            navigate('Chat');
          }}
        />
      )}
      <div
        data-app-shell=""
        className="bg-app-bg flex h-screen w-screen min-w-0 flex-col overflow-hidden"
      >
        <MeshcordNavigation
          section={section?.id}
          badgeCounts={badges}
          compact={compact}
          sidebarOpen={drawer}
          launcherOpen={launcher}
          selectSection={selectMode}
          showTools={() => {
            setDrawer(false);
            setLauncher((v) => !v);
          }}
          toggleSidebar={() => {
            setDrawer((v) => !v);
          }}
        />
        <div className="meshcord-body flex min-h-0 min-w-0 flex-1">
          {compact && drawer && (
            <button
              type="button"
              className="meshcord-backdrop"
              aria-label={t('common.close')}
              onClick={() => {
                setDrawer(false);
              }}
            />
          )}
          {(!compact || drawer) && (
            <MeshcordSidebar
              identity={identity}
              chatActive={chatActive}
              roomsActive={slot === 'Rooms'}
              activeBoardKey={slot === 'Boards' ? boardKey : null}
              orderScope={runtime.selfNodeId > 0 ? 'meshcore:' + String(runtime.selfNodeId) : null}
              channelUnread={inbox.channelUnread}
              dmUnread={inbox.dmUnread}
              roomUnread={inbox.roomUnread}
              boardUnread={inbox.boardUnread}
              channels={inbox.channels}
              dms={inbox.dms}
              rooms={inbox.rooms}
              boards={inbox.boards}
              compact={compact}
              pins={pins
                .map((s, i) => ({
                  tabIndex: findTabIndexForSlot(mappings, s),
                  label: mappings.displayTabLabels[findTabIndexForSlot(mappings, s)],
                  shortcut: formatShortcut(String(i + 1), platform),
                }))
                .filter((p) => p.tabIndex >= 0)}
              radioLabel={runtime.selfInfo?.name ?? 'meshcore'}
              radioStatus={t('connection.status.' + runtime.state.status, {
                defaultValue: runtime.state.status,
              })}
              incidentCount={incidents}
              selectChannel={session.openChannel}
              selectDm={session.openDm}
              selectRoom={openRoom}
              selectBoard={openBoard}
              selectPanel={navigate}
              selectPin={selectTab}
              showTools={() => {
                setDrawer(false);
                setLauncher(true);
              }}
            />
          )}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <SectionHeader
              section={section}
              sectionLabel={section ? t(NAV_SECTION_LABEL_KEYS[section.id]) : ''}
              activeTabIndex={tab}
              badgeCounts={badges}
              onTabSelect={selectTab}
              actions={
                <>
                  <MeshcoreFloodAdvertHeaderButton
                    disabled={!session.operational}
                    onSend={runtime.sendAdvert}
                    onSendZeroHop={runtime.sendZeroHopAdvert}
                  />
                  <RadioChatSyncButton
                    onSync={runtime.syncRadioChats}
                    disabled={!session.operational}
                    feedback="toast"
                  />
                  <LanguageSelector />
                  <QuitButton />
                </>
              }
            />
            <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
              <div
                role="tabpanel"
                aria-label={mappings.displayTabLabels[tab]}
                id={'panel-' + String(TAB_SLOT_IDS.indexOf(slot))}
                data-meshcord-route={slot}
                className="h-full min-h-0 min-w-0 overflow-auto"
              >
                <ErrorBoundary key={identity} resetKeys={[slot]}>
                  <Suspense fallback={<output aria-busy="true">{t('app.loadingPanel')}</output>}>
                    {!onboarding && (visitedChat || chatActive) && (
                      <div hidden={!chatActive} className="h-full min-h-0">
                        <ChatRoute
                          session={session}
                          visible={visible && chatActive}
                          target={target}
                          onTargetConsumed={() => {
                            setTarget(null);
                          }}
                          focus={focus}
                          onFocusConsumed={() => {
                            setFocus(null);
                          }}
                          onOpenGlobalMessageSearch={() => {
                            setOverlay('search');
                          }}
                          onOpenRoom={openRoom}
                        />
                      </div>
                    )}
                    <ConversationRoutes
                      session={session}
                      slot={slot}
                      boardKey={boardKey}
                      roomPeer={destination?.kind === 'room' ? destination.id : null}
                      onBoardChange={updateBoard}
                      onDirectoryChange={inbox.refreshDirectory}
                      onRoomChange={updateRoom}
                      onOpenInfrastructure={(id) => {
                        setInfra(id);
                        navigate('Modules');
                      }}
                      visible={visible}
                    />
                    <NetworkRoutes
                      session={session}
                      slot={slot}
                      contact={contact}
                      selectContact={setContact}
                    />
                    {deviceTools.has(slot) && (
                      <DeviceRoutes
                        session={session}
                        slot={slot}
                        focusPeer={infra}
                        onFocusConsumed={() => {
                          setInfra(null);
                        }}
                      />
                    )}
                    {diagnosticTools.has(slot) && (
                      <DiagnosticsRoutes session={session} slot={slot} />
                    )}
                    {operatorTools.has(slot) && (
                      <OperatorRoutes
                        session={session}
                        slot={slot}
                        logVisible={logVisible}
                        onLogVisibleChange={changeLog}
                      />
                    )}
                  </Suspense>
                </ErrorBoundary>
              </div>
            </main>
          </div>
        </div>
        <WorkspaceStatus session={session} />
      </div>
      <Suspense fallback={null}>
        {launcher && (
          <WorkspaceLauncher
            session={session}
            inbox={inbox}
            sections={sections}
            pins={pins}
            compact={compact}
            onPin={(s) => {
              const next = toggleLauncherPin(pins, s);
              writeLauncherPins(next);
              setPins(next);
            }}
            onTab={selectTab}
            onBoard={openBoard}
            onSetting={openSetting}
            onClose={() => {
              setLauncher(false);
            }}
          />
        )}
        <ChatOverlays
          session={session}
          active={overlay}
          onChange={setOverlay}
          onFocusMessage={setFocus}
          onOpenRoom={openRoom}
        />
        {logVisible && (
          <LogPanel
            protocol="meshcore"
            deviceLogs={runtime.deviceLogs}
            variant="overlay"
            onClose={() => {
              changeLog(false);
            }}
          />
        )}
      </Suspense>
    </>
  );
}
