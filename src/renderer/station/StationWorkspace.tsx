import { useCallback, useEffect, useRef, useState } from 'react';

import type { StationCommand } from '../../shared/stationContract';
import type {
  StationDesktopApi,
  StationDesktopHistory,
  StationDesktopSnapshot,
  StationSearchHit,
} from '../../shared/stationDesktop';
import { projectStationChanges, snapshotAfterPage } from '../../shared/stationProjection';
import { AppearanceControl } from './AppearanceControl';
import { ChatChannelDialog } from './ChatChannelDialog';
import type { ChatChannelTarget } from './chatChannelSlot';
import { ConversationDirectory } from './ConversationDirectory';
import { describeFailure } from './describeFailure';
import { MessageSearch } from './MessageSearch';
import { notificationChanges, notificationPolicy } from './notificationPolicy';
import { PendingCommands } from './PendingCommands';
import { ProfileTransfer } from './ProfileTransfer';
import { cachedProjection, saveProjection } from './projectionCache';
import { ReceiverStudy } from './ReceiverStudy';
import { StationAnalyzerSources } from './StationAnalyzerSources';
import { StationBoards } from './StationBoards';
import { StationChat } from './StationChat';
import { StationDevices } from './StationDevices';
import { StationBrand, StationIcon } from './StationIcon';
import { StationIncidents } from './StationIncidents';
import { StationMonitor } from './StationMonitor';
import { type Destination, StationNavigation, type ToolTarget } from './StationNavigation';
import { StationNetwork } from './StationNetwork';
import { StationRooms } from './StationRooms';
import { StationSchedules } from './StationSchedules';
import { StationTraffic } from './StationTraffic';

type WithoutId<T> = T extends StationCommand ? Omit<T, 'command_id'> : never;
export type RunCommand = (input: WithoutId<StationCommand>) => Promise<boolean>;
const profileKey = 'meshcord.station.profile';

export { describeFailure };

export function StationWorkspace({ api }: { api: StationDesktopApi }) {
  const [profile, setProfile] = useState(() => localStorage.getItem(profileKey) ?? 'default');
  const [session, setSession] = useState<{
    profile: string;
    snapshot: StationDesktopSnapshot;
    destination?: Destination;
  } | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const appearanceProfile = session?.profile ?? (localStorage.getItem(profileKey) || 'default');
  const opening = useRef(false);
  const openProfile = useCallback(
    async (name: string, destination?: Destination) => {
      if (opening.current) return;
      opening.current = true;
      setWorking(true);
      setError('');
      try {
        const cached = await cachedProjection(name);
        const snapshot =
          cached?.session_id && (await api.resumeProjection(name, cached.session_id, cached.cursor))
            ? cached
            : await api.open(name);
        localStorage.setItem(profileKey, name);
        setSession({ profile: name, snapshot, destination });
      } catch (cause) {
        // catch-no-log-ok the chooser displays the station error and lets the operator retry
        setError(describeFailure(cause));
      } finally {
        opening.current = false;
        setWorking(false);
      }
    },
    [api],
  );
  useEffect(() => {
    const remembered = localStorage.getItem(profileKey);
    if (!remembered) return;
    const resume = window.setTimeout(() => void openProfile(remembered), 0);
    return () => {
      window.clearTimeout(resume);
    };
  }, [openProfile]);

  return (
    <div className="station-shell">
      {!session && (
        <header className="station-header">
          <StationBrand />
          <AppearanceControl key={appearanceProfile} profile={appearanceProfile} />
        </header>
      )}
      {session ? (
        <StationSession
          key={session.profile}
          api={api}
          profile={session.profile}
          switchProfile={() => {
            setSession(null);
            setError('');
          }}
          initial={session.snapshot}
          destination={session.destination}
        />
      ) : (
        <main className="station-welcome">
          <div className="station-glyph" aria-hidden>
            ⌁
          </div>
          <h1>open your station</h1>
          <p>
            chat over meshcore radio and see which messages nearby repeaters heard. your station
            keeps the history on this computer and can keep listening after you close the window.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const action = e.nativeEvent.submitter;
              const target = action instanceof HTMLButtonElement ? action.value : '';
              void openProfile(
                profile,
                target === 'chat' || target === 'profile' ? target : undefined,
              );
            }}
          >
            <label htmlFor="station-profile">local profile</label>
            <input
              id="station-profile"
              aria-describedby="station-profile-help"
              value={profile}
              onChange={(e) => {
                setProfile(e.target.value);
              }}
              disabled={working}
              pattern={'[a-z0-9][a-z0-9_\\-]{0,63}'}
              maxLength={64}
              required
              autoCapitalize="none"
              spellCheck={false}
            />
            <button className="station-primary" disabled={working}>
              {working ? 'opening station…' : 'open station'}
            </button>
            <div className="station-welcome-options">
              <button value="chat" disabled={working}>
                explore offline
              </button>
              <button value="profile" disabled={working}>
                import existing profile
              </button>
            </div>
          </form>
          <p id="station-profile-help" className="station-caption">
            for your first radio, keep the default profile and choose open station. the desktop and
            cli share this profile.
          </p>
          {error && (
            <p role="alert" className="station-error">
              {error}
            </p>
          )}
        </main>
      )}
    </div>
  );
}

function StationSession({
  api,
  profile,
  initial,
  destination,
  switchProfile,
}: {
  api: StationDesktopApi;
  profile: string;
  initial: StationDesktopSnapshot;
  switchProfile: () => void;
  destination?: Destination;
}) {
  const [recentHistory] = useState(() => new Map<string, StationDesktopHistory>());
  const [snapshot, setSnapshot] = useState(initial);
  const [chatRevision, setChatRevision] = useState(initial.cursor);
  const [selected, setSelected] = useState<string | null>(
    initial.conversations[0]?.conversation_id ?? null,
  );
  const [page, setPage] = useState<Destination>(
    destination ?? (initial.conversations.length ? 'chat' : 'radios'),
  );
  const [connection, setConnection] = useState('');
  const [connectionEpoch, setConnectionEpoch] = useState(0);
  const [tool, setTool] = useState<ToolTarget>();
  const [roomTarget, setRoomTarget] = useState<{ radio: string; peer: string }>();
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [receiptEpoch, setReceiptEpoch] = useState(0);
  const [extra, setExtra] = useState<StationDesktopSnapshot['conversations']>([]);
  const [more, setMore] = useState(initial.next);
  const [detail, setDetail] = useState(false);
  const [channelTarget, setChannelTarget] = useState<ChatChannelTarget>();
  const visibleConversation = useRef<string | null>(null);
  useEffect(() => {
    visibleConversation.current =
      page === 'chat' ? (selected ?? snapshot.conversations[0]?.conversation_id ?? null) : null;
  }, [page, selected, snapshot.conversations]);
  const [searchHit, setSearchHit] = useState<StationSearchHit | null>(null);
  const [contextRow, setContextRow] = useState<
    StationDesktopSnapshot['conversations'][number] | null
  >(null);

  useEffect(() => {
    let mounted = true;
    let reconnect = false;
    let prior = initial;
    let saveTimer: ReturnType<typeof setTimeout> | undefined;
    function queueSave() {
      saveTimer ??= setTimeout(() => {
        saveTimer = undefined;
        void saveProjection(profile, prior);
      }, 1000);
    }
    queueSave();
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function observe() {
      while (mounted) {
        try {
          const changes = await api.changed(profile, prior.cursor);
          if (!mounted) return;
          // The visible transcript and the sidebar can read the same commit independently.
          if (
            visibleConversation.current &&
            changes !== 'resync' &&
            changes.some(
              (event) =>
                event.kind !== 'checkpoint' &&
                event.conversation_id === visibleConversation.current,
            )
          )
            setChatRevision(changes.at(-1)!.cursor);
          const patch = await projectStationChanges(prior, changes, (id) =>
            api.conversation(profile, id),
          ).catch(() => null);
          const fresh = patch ?? snapshotAfterPage(prior, await api.snapshot(profile), changes);
          if (!mounted) return;
          const policy = notificationPolicy(profile);
          if (!reconnect && policy.enabled) {
            const notices = notificationChanges(prior.conversations, fresh.conversations, changes);
            const visible =
              document.hasFocus() &&
              document.querySelector('.station-chat')?.getClientRects().length
                ? visibleConversation.current
                : null;
            const tasks = [
              ...notices.clear.map((id) => api.clearNotifications(profile, id)),
              ...notices.notify
                .filter((row) => row.conversation_id !== visible)
                .map((row) =>
                  api.notify(profile, row.conversation_id, row.last_message_id!, policy.contents),
                ),
            ];
            void Promise.all(tasks).catch((cause: unknown) => {
              if (mounted) setError(describeFailure(cause));
            });
          }
          if (prior !== fresh) queueSave();
          prior = fresh;
          if (!patch) setChatRevision(fresh.cursor);
          if (reconnect) setConnectionEpoch((n) => n + 1);
          reconnect = false;
          setSnapshot(fresh);
          if (!patch) {
            setExtra([]);
            setMore(fresh.next);
          }
          setConnection('');
        } catch (cause) {
          // catch-no-log-ok stale status explains reconnects to the operator
          if (!mounted) return;
          setConnection(describeFailure(cause));
          reconnect = true;
          await new Promise<void>((resolve) => {
            timer = setTimeout(resolve, 2000);
          });
        }
      }
    }
    void observe();
    return () => {
      mounted = false;
      clearTimeout(timer);
      if (saveTimer) {
        clearTimeout(saveTimer);
        void saveProjection(profile, prior);
      }
      void api.cancelWatch().catch(() => undefined);
      void api.clearNotifications(profile).catch(() => undefined);
    };
  }, [api, profile, initial]);

  const all = [...snapshot.conversations, ...extra];
  const visibleRow = selected ? all.find((row) => row.conversation_id === selected) : all[0];
  const chosen = visibleRow ?? (contextRow?.conversation_id === selected ? contextRow : undefined);
  const channelConnected =
    !connection && snapshot.radios.some((r) => r.radio_id === channelTarget?.radio);
  const manageChannel = (radio: string, remove?: ChatChannelTarget['remove']) => {
    const companion = snapshot.radios.find((entry) => entry.radio_id === radio);
    if (!companion) return;
    setError('');
    setChannelTarget({ radio, radioName: companion.name, remove });
  };
  useEffect(() => {
    if (!selected || visibleRow) return;
    let current = true;
    void api
      .conversation(profile, selected)
      .then((row) => {
        if (current) setContextRow(row);
      })
      .catch((cause: unknown) => {
        if (current) setError(describeFailure(cause));
      });
    return () => {
      current = false;
    };
  }, [api, profile, selected, visibleRow, snapshot.cursor]);
  const openConversation = (id: string, hit: StationSearchHit | null = null) => {
    setSearchHit(hit);
    setSelected(id);
    setDetail(true);
    setPage('chat');
  };
  useEffect(
    () =>
      api.onNotificationOpen((name, hit) => {
        if (name !== profile) return;
        openConversation(hit.conversation_id, hit);
      }),
    [api, profile],
  );
  const readSettings = useCallback(
    (radio: string) => api.radioSettings(profile, radio),
    [api, profile],
  );
  const readDevice = useCallback(
    (radio: string, key: string) => api.deviceSetting(profile, radio, key),
    [api, profile],
  );
  const run: RunCommand = async (input) => {
    if (pending.current || connection) return false;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await api.command(profile, { ...input, command_id: crypto.randomUUID() });
      return true;
    } catch (cause) {
      // catch-no-log-ok the command alert displays the station error
      setError(describeFailure(cause));
      setReceiptEpoch((n) => n + 1);
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <header className="station-header station-toolbar">
        <StationBrand />
        <StationNavigation
          profile={profile}
          page={page}
          open={(target) => {
            setRoomTarget(undefined);
            setTool(target);
            setPage(target.page);
          }}
        />
        <div className="station-header-actions">
          <MessageSearch
            api={api}
            profile={profile}
            snapshot={snapshot}
            selectedRadio={chosen?.radio_id}
            choose={(hit) => {
              openConversation(hit.conversation_id, hit);
            }}
          />
          {!connection && snapshot.radios[0] && (
            <StationTraffic
              key={snapshot.radios[0].radio_id}
              api={api}
              profile={profile}
              radio={snapshot.radios[0].radio_id}
              open={() => {
                setTool({
                  page: 'monitor',
                  label: 'packet inspector',
                  terms: '',
                  monitor: 'packets',
                });
                setPage('monitor');
              }}
            />
          )}
          <button
            className="station-status"
            onClick={switchProfile}
            aria-label="switch profile"
            title={'switch profile · ' + profile}
          >
            <span data-connected={!connection} />
            <strong>{snapshot.radios[0]?.name || profile}</strong>
            <small>
              {connection
                ? 'reconnecting'
                : snapshot.radios.length
                  ? 'connected'
                  : 'station online'}
            </small>
          </button>
          <AppearanceControl profile={profile} />
        </div>
      </header>
      {connection && (
        <p role="status" className="station-banner">
          connection lost · showing the last snapshot. {connection}{' '}
          <button
            disabled={restarting}
            onClick={() => {
              setRestarting(true);
              void api
                .open(profile)
                .then(setSnapshot, (cause: unknown) => {
                  setError(describeFailure(cause));
                })
                .finally(() => {
                  setRestarting(false);
                });
            }}
          >
            retry station connection
          </button>
        </p>
      )}
      {error && (
        <div role="alert" className="station-error">
          {error}{' '}
          <button
            onClick={() => {
              setError('');
            }}
          >
            dismiss
          </button>
        </div>
      )}
      <PendingCommands api={api} profile={profile} online={!connection} epoch={receiptEpoch} />
      {page !== 'chat' && (
        <div className="station-tool-workspace">
          <aside className="station-tool-sidebar" aria-label="station shortcuts">
            <h2>station directory</h2>
            <button
              onClick={() => {
                setTool(undefined);
                setPage('network');
              }}
            >
              <StationIcon name="network" />
              contact directory
            </button>
            <button
              onClick={() => {
                setPage('map');
              }}
            >
              <StationIcon name="map" />
              station map
            </button>
            <button
              onClick={() => {
                setRoomTarget(undefined);
                setPage('rooms');
              }}
            >
              <StationIcon name="rooms" />
              room servers
            </button>
            <h2>monitor</h2>
            <button
              aria-current={page === 'spectrum' ? 'page' : undefined}
              onClick={() => {
                setPage('spectrum');
              }}
            >
              <StationIcon name="spectrum" />
              receiver spectrum
            </button>
            <button
              onClick={() => {
                setTool({ page: 'monitor', label: 'packet log', terms: '', monitor: 'packets' });
                setPage('monitor');
              }}
            >
              <StationIcon name="tools" />
              packet log
            </button>
            <h2>station</h2>
            <button
              aria-current={page === 'analyzers' ? 'page' : undefined}
              onClick={() => {
                setPage('analyzers');
              }}
            >
              <StationIcon name="observations" /> observation sources
            </button>
            <button
              onClick={() => {
                setPage('radios');
              }}
            >
              <StationIcon name="radio" />
              radio settings
            </button>
            <button
              onClick={() => {
                setPage('profile');
              }}
            >
              <StationIcon name="settings" />
              profile transfer
            </button>
          </aside>
          <div className="station-tool-view">
            {page === 'analyzers' ? (
              <StationAnalyzerSources
                api={api}
                profile={profile}
                snapshot={snapshot}
                preferredRadio={chosen?.radio_id}
                run={run}
                disabled={busy || !!connection}
              />
            ) : page === 'profile' ? (
              <ProfileTransfer profile={profile} api={api} />
            ) : page === 'rooms' ? (
              <StationRooms
                api={api}
                profile={profile}
                snapshot={snapshot}
                radioId={roomTarget?.radio ?? chosen?.radio_id}
                initialHost={roomTarget?.peer}
                openThread={(id) => {
                  openConversation(id);
                }}
              />
            ) : page === 'network' || page === 'map' ? (
              <StationNetwork
                key={tool?.directory ?? page}
                initialTab={tool?.directory}
                api={api}
                mode={page}
                profile={profile}
                snapshot={snapshot}
                radioId={chosen?.radio_id}
                onOpenRoom={(radio, peer) => {
                  setRoomTarget({ radio, peer });
                  setTool(undefined);
                  setPage('rooms');
                }}
                onOpenConversation={(id) => {
                  openConversation(id);
                }}
              />
            ) : page === 'broadcasts' ? (
              <StationSchedules
                api={api}
                profile={profile}
                snapshot={snapshot}
                run={run}
                disabled={busy || !!connection}
              />
            ) : page === 'boards' ? (
              <StationBoards
                api={api}
                profile={profile}
                snapshot={snapshot}
                radioId={chosen?.radio_id}
                run={run}
                disabled={busy || !!connection}
              />
            ) : page === 'incidents' ? (
              <StationIncidents
                api={api}
                profile={profile}
                snapshot={snapshot}
                run={run}
                disabled={busy || !!connection}
                openChat={openConversation}
              />
            ) : page === 'monitor' ? (
              <StationMonitor
                key={[tool?.monitor ?? 'monitor', connectionEpoch].join(':')}
                initialView={tool?.monitor}
                api={api}
                profile={profile}
                snapshot={snapshot}
              />
            ) : page === 'spectrum' ? (
              <ReceiverStudy profile={profile} snapshot={snapshot} api={api} />
            ) : page === 'radios' ? (
              <StationDevices
                snapshot={snapshot}
                disabled={busy || !!connection}
                run={run}
                listPorts={() => api.ports(profile)}
                discover={() => api.bluetooth(profile)}
                readSettings={readSettings}
                revealWifi={(radio) => api.revealWifi(profile, radio)}

                identities={{
                  list: () => api.identityBackups(profile),
                  inspect: (device) => api.inspectIdentity(profile, device),
                }}

                readDevice={readDevice}
              />
            ) : null}
          </div>
        </div>
      )}
      <div role="main" className="station-workspace" data-detail={detail} hidden={page !== 'chat'}>
        <ConversationDirectory
          profile={profile}
          manageChannel={manageChannel}
          snapshot={snapshot}
          rows={all}
          openRadios={() => {
            setPage('radios');
          }}
          openBoards={() => {
            setPage('boards');
          }}
          selected={chosen?.conversation_id}
          open={(id) => {
            openConversation(id);
          }}
          busy={busy || !!connection}
          run={run}
          loadMore={
            more
              ? async () => {
                  try {
                    const next = await api.snapshot(profile, more);
                    setExtra((rows) => [
                      ...new Map(
                        [...rows, ...next.conversations]
                          .filter(
                            (c) =>
                              !snapshot.conversations.some(
                                (row) => row.conversation_id === c.conversation_id,
                              ),
                          )
                          .map((c) => [c.conversation_id, c]),
                      ).values(),
                    ]);
                    setMore(next.next);
                  } catch (cause) {
                    // catch-no-log-ok the pagination error is displayed
                    setError(describeFailure(cause));
                  }
                }
              : undefined
          }
        />
        {chosen ? (
          <StationChat
            recentHistory={recentHistory}
            key={chosen.conversation_id + '|' + (searchHit?.message_id ?? '')}
            searchHit={searchHit}
            api={api}
            profile={profile}
            conversation={chosen}
            removeChannel={() => {
              manageChannel(chosen.radio_id, chosen);
            }}
            openAnalyzers={
              snapshot.capabilities?.includes('analyzer.sources.v1')
                ? () => {
                    setPage('analyzers');
                  }
                : undefined
            }
            visible={page === 'chat'}
            stationOffline={!!connection}
            radio={snapshot.radios.find((r) => r.radio_id === chosen.radio_id)?.name}
            cursor={chatRevision}
            disabled={busy || !!connection}
            run={run}
            back={() => {
              setDetail(false);
            }}
          />
        ) : (
          <div className="station-empty">
            <h2>no channels yet</h2>
            <button
              onClick={() => {
                setPage('radios');
              }}
            >
              set up a radio
            </button>
          </div>
        )}
      </div>
      {channelTarget && (
        <ChatChannelDialog
          key={channelConnected ? 'connected' : 'offline'}
          target={channelTarget}
          read={readSettings}
          run={run}
          connected={channelConnected}
          busy={busy}
          error={error}
          close={() => {
            setChannelTarget(undefined);
          }}
        />
      )}
    </>
  );
}
