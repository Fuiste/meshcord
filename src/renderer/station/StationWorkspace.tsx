import { useEffect, useRef, useState } from 'react';

import type { StationCommand } from '../../shared/stationContract';
import type {
  StationDesktopApi,
  StationDesktopSnapshot,
  StationSearchHit,
} from '../../shared/stationDesktop';
import { AppearanceControl } from './AppearanceControl';
import { MessageSearch } from './MessageSearch';
import { ProfileTransfer } from './ProfileTransfer';
import { ReceiverStudy } from './ReceiverStudy';
import { StationBoards } from './StationBoards';
import { StationChat } from './StationChat';
import { StationDevices } from './StationDevices';
import { StationIncidents } from './StationIncidents';
import { StationMonitor } from './StationMonitor';
import { StationNetwork } from './StationNetwork';
import { StationRooms } from './StationRooms';
import { StationSchedules } from './StationSchedules';

const destinations = [
  'chat',
  'boards',
  'network',
  'map',
  'spectrum',
  'radios',
  'profile',
  'broadcasts',
  'monitor',
  'rooms',
  'incidents',
] as const;
type Destination = (typeof destinations)[number];

type WithoutId<T> = T extends StationCommand ? Omit<T, 'command_id'> : never;
export type RunCommand = (input: WithoutId<StationCommand>) => Promise<boolean>;
const profileKey = 'meshcord.station.profile';

export function describeFailure(error: unknown): string {
  return error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    : 'Station request failed';
}

export function StationWorkspace({ api }: { api: StationDesktopApi }) {
  const [profile, setProfile] = useState(() => localStorage.getItem(profileKey) ?? 'default');
  const [session, setSession] = useState<{
    profile: string;
    snapshot: StationDesktopSnapshot;
  } | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const appearanceProfile = session?.profile ?? (localStorage.getItem(profileKey) || 'default');

  return (
    <div className="station-shell">
      <header className="station-header">
        <div className="station-brand">
          <span className="station-symbol" aria-hidden>
            ⌁
          </span>{' '}
          meshcord <span className="station-qualifier">station</span>
        </div>
        <div className="station-header-actions">
          {session && (
            <button
              type="button"
              onClick={() => {
                setSession(null);
                setError('');
              }}
            >
              switch profile
            </button>
          )}
          <AppearanceControl key={appearanceProfile} profile={appearanceProfile} />
        </div>
      </header>
      {session ? (
        <StationSession
          key={session.profile}
          api={api}
          profile={session.profile}
          initial={session.snapshot}
        />
      ) : (
        <main className="station-welcome">
          <div className="station-glyph" aria-hidden>
            ⌁
          </div>
          <h1>open your station</h1>
          <p>
            use the same profile as your cli to share conversations, radios and delivery evidence.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (working) return;
              setWorking(true);
              setError('');
              try {
                const snapshot = await api.open(profile);
                localStorage.setItem(profileKey, profile);
                setSession({ profile, snapshot });
              } catch (cause) {
                // catch-no-log-ok shown in the profile form
                setError(describeFailure(cause));
              } finally {
                setWorking(false);
              }
            }}
          >
            <label htmlFor="station-profile">local profile</label>
            <input
              id="station-profile"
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
          </form>
          <p className="station-caption">
            opens the running station or starts it locally. the station stays available when this
            window closes.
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
}: {
  api: StationDesktopApi;
  profile: string;
  initial: StationDesktopSnapshot;
}) {
  const [snapshot, setSnapshot] = useState(initial);
  const [selected, setSelected] = useState<string | null>(
    initial.conversations[0]?.conversation_id ?? null,
  );
  const [page, setPage] = useState<Destination>(initial.conversations.length ? 'chat' : 'radios');
  const [filter, setFilter] = useState('');
  const [connection, setConnection] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const intents = useRef(new Map<string, string>());
  const [extra, setExtra] = useState<StationDesktopSnapshot['conversations']>([]);
  const [more, setMore] = useState(initial.next);
  const [detail, setDetail] = useState(false);
  const [searchHit, setSearchHit] = useState<StationSearchHit | null>(null);
  const [contextRow, setContextRow] = useState<
    StationDesktopSnapshot['conversations'][number] | null
  >(null);

  useEffect(() => {
    let mounted = true;
    let cursor = initial.cursor;
    let reconnect = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function observe() {
      while (mounted) {
        try {
          if (!reconnect) await api.changed(profile, cursor);
          if (!mounted) return;
          const fresh = await api.snapshot(profile);
          if (!mounted) return;
          cursor = fresh.cursor;
          reconnect = false;
          setSnapshot(fresh);
          setExtra([]);
          setMore(fresh.next);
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
      void api.cancelWatch().catch(() => undefined);
    };
  }, [api, profile, initial]);

  const all = [...snapshot.conversations, ...extra];
  const visibleRow = selected ? all.find((row) => row.conversation_id === selected) : all[0];
  const chosen = visibleRow ?? (contextRow?.conversation_id === selected ? contextRow : undefined);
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
  const run: RunCommand = async (input) => {
    if (pending.current || connection) return false;
    pending.current = true;
    setBusy(true);
    setError('');
    const key = JSON.stringify(input);
    const id = intents.current.get(key) ?? crypto.randomUUID();
    intents.current.set(key, id);
    try {
      await api.command(profile, { ...input, command_id: id });
      intents.current.delete(key);
      return true;
    } catch (cause) {
      // catch-no-log-ok the command alert displays the station error
      setError(describeFailure(cause));
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  return (
    <>
      <div className="station-toolbar">
        <nav aria-label="station views">
          {destinations.map((destination) => (
            <button
              key={destination}
              aria-current={page === destination ? 'page' : undefined}
              onClick={() => {
                setPage(destination);
              }}
            >
              {destination}
            </button>
          ))}
          <MessageSearch
            api={api}
            profile={profile}
            snapshot={snapshot}
            selectedRadio={chosen?.radio_id}
            choose={(hit) => {
              openConversation(hit.conversation_id, hit);
            }}
          />
        </nav>
        <div className="station-status">
          <span data-connected={!connection} />
          {profile} · {connection ? 'reconnecting' : 'station online'}
        </div>
      </div>
      {connection && (
        <p role="status" className="station-banner">
          connection lost · showing the last snapshot. {connection}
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
      {page === 'network' || page === 'map' ? (
        <StationNetwork
          api={api}
          mode={page}
          profile={profile}
          snapshot={snapshot}
          radioId={chosen?.radio_id}
          onOpenConversation={(id) => {
            openConversation(id);
          }}
        />
      ) : page === 'profile' ? (
        <ProfileTransfer api={api} profile={profile} />
      ) : page === 'broadcasts' ? (
        <StationSchedules
          api={api}
          profile={profile}
          snapshot={snapshot}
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
      ) : page === 'rooms' ? (
        <StationRooms
          api={api}
          profile={profile}
          snapshot={snapshot}
          radioId={chosen?.radio_id}
          openThread={openConversation}
        />
      ) : page === 'monitor' ? (
        <StationMonitor api={api} profile={profile} snapshot={snapshot} />
      ) : page === 'boards' ? (
        <StationBoards
          api={api}
          profile={profile}
          snapshot={snapshot}
          radioId={chosen?.radio_id}
          run={run}
          disabled={busy || !!connection}
        />
      ) : page === 'spectrum' ? (
        <ReceiverStudy profile={profile} snapshot={snapshot} api={api} />
      ) : page === 'radios' ? (
        <StationDevices
          snapshot={snapshot}
          disabled={busy || !!connection}
          run={run}
          listPorts={() => api.ports(profile)}
        />
      ) : (
        <main className="station-workspace" data-detail={detail}>
          <aside aria-label="conversations" className="station-directory">
            <h2>conversations</h2>
            <input
              aria-label="find a conversation"
              placeholder="find a conversation…"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
              }}
            />
            <div className="station-rows">
              {all
                .filter((c) => c.name.toLowerCase().includes(filter.toLowerCase()))
                .map((c) => (
                  <button
                    key={c.conversation_id}
                    className="station-row"
                    aria-current={
                      chosen?.conversation_id === c.conversation_id ? 'true' : undefined
                    }
                    aria-label={
                      c.name + (c.unread_count ? ', ' + String(c.unread_count) + ' unread' : '')
                    }
                    onClick={() => {
                      openConversation(c.conversation_id);
                    }}
                  >
                    <span className="station-hash" aria-hidden>
                      {c.kind === 'direct' ? '@' : '#'}
                    </span>
                    <span>
                      <strong>{c.name || 'unnamed channel'}</strong>
                      <small>
                        {c.preview ||
                          snapshot.radios.find((r) => r.radio_id === c.radio_id)?.name ||
                          c.radio_id.slice(0, 12)}
                      </small>
                    </span>
                    {c.unread_count > 0 && <b className="station-count">{c.unread_count}</b>}
                  </button>
                ))}
            </div>
            {all.length === 0 && (
              <p className="station-caption">connect a companion to load its channels.</p>
            )}
            {more && (
              <button
                disabled={busy}
                onClick={async () => {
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
                }}
              >
                more conversations
              </button>
            )}
          </aside>
          {chosen ? (
            <StationChat
              key={chosen.conversation_id + '|' + (searchHit?.message_id ?? '')}
              searchHit={searchHit}
              api={api}
              profile={profile}
              conversation={chosen}
              radio={snapshot.radios.find((r) => r.radio_id === chosen.radio_id)?.name}
              cursor={snapshot.cursor}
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
        </main>
      )}
    </>
  );
}
