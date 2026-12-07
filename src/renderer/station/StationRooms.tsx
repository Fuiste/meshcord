import { useEffect, useRef, useState } from 'react';

import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import type {
  RoomClientAction,
  RoomDirectory,
  RoomOperation,
} from '../../shared/stationRoomDesktop';
import { radioChoices } from './radioChoices';
import { describeFailure } from './StationWorkspace';

interface RoomProps {
  api: StationDesktopApi;
  profile: string;
  openThread: (id: string) => void;
}
const roleNames = {
  readonly: 'read only',
  readwrite: 'read and write',
  admin: 'administrator',
} as const;

export function StationRooms({
  api,
  profile,
  snapshot,
  radioId,
  initialHost,
  openThread,
}: RoomProps & { snapshot: StationDesktopSnapshot; radioId?: string; initialHost?: string }) {
  const choices = radioChoices(snapshot);
  for (const retained of snapshot.directory_radios ?? []) {
    if (!choices.has(retained)) choices.set(retained, retained.slice(0, 12));
  }
  const [choice, setChoice] = useState('');
  const radio = [choice, radioId, ...choices.keys()].find((id) => id && choices.has(id));
  return (
    <main className="station-profile">
      <header>
        <p>network</p>
        <h1>rooms</h1>
      </header>
      {radio ? (
        <>
          <label>
            room radio
            <select
              value={radio}
              onChange={(event) => {
                setChoice(event.target.value);
              }}
            >
              {[...choices].map(([id, name]) => (
                <option key={id} value={id}>
                  {name} · {id.slice(0, 12)}
                </option>
              ))}
            </select>
          </label>
          <RoomHosts
            key={radio}
            api={api}
            profile={profile}
            radio={radio}
            initialHost={radio === radioId ? initialHost : undefined}
            live={snapshot.radios.some((r) => r.radio_id === radio)}
            cursor={snapshot.cursor}
            openThread={openThread}
          />
        </>
      ) : (
        <p>connect a meshcore companion to discover room hosts.</p>
      )}
    </main>
  );
}

function RoomHosts({
  api,
  profile,
  radio,
  live,
  cursor,
  initialHost,
  openThread,
}: RoomProps & { radio: string; live: boolean; cursor: string; initialHost?: string }) {
  const [page, setPage] = useState<RoomDirectory | null>(null),
    [hostKey, setHostKey] = useState(initialHost ?? '');
  const requested = useRef(initialHost);
  const [pages, setPages] = useState<string[]>([]),
    [failure, setFailure] = useState('');
  const after = pages.at(-1);
  useEffect(() => {
    let current = true;
    void api
      .roomHosts(profile, radio, after)
      .then(async (next) => {
        const target = requested.current;
        if (target) {
          const cursors: string[] = [];
          while (
            current &&
            next.next &&
            !next.hosts.some((host) => host.peer_key === target) &&
            next.next < target
          ) {
            const token = next.next;
            cursors.push(token);
            next = await api.roomHosts(profile, radio, token);
          }
          if (!current) return;
          requested.current = undefined;
          if (cursors.length) setPages(cursors);
        }
        if (current) {
          setPage(next);
          setFailure(
            target && !next.hosts.some((host) => host.peer_key === target)
              ? 'this room is no longer in the saved host directory.'
              : '',
          );
        }
      })
      .catch((cause: unknown) => {
        if (current) setFailure(describeFailure(cause));
      });
    return () => {
      current = false;
    };
  }, [api, profile, radio, cursor, after]);
  const host = page?.hosts.find((h) => h.peer_key === hostKey);
  const membership = page?.memberships.find((m) => m.peer_key === hostKey);
  return (
    <section>
      <h2>room hosts</h2>
      {failure && <p role="alert">{failure}</p>}
      {page?.hosts.length === 0 && (
        <p>
          no saved room hosts on this page. refresh contacts in network to discover nearby hosts.
        </p>
      )}
      {!!page?.hosts.length && (
        <label>
          room host
          <select
            value={host?.peer_key ?? ''}
            onChange={(event) => {
              setHostKey(event.target.value);
            }}
          >
            <option value="">choose a room host</option>
            {page.hosts.map((row) => (
              <option value={row.peer_key} key={row.peer_key}>
                {row.name || 'unnamed host'} · {row.peer_key.slice(0, 12)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="board-actions">
        {pages.length > 0 && (
          <button
            onClick={() => {
              setPages((p) => p.slice(0, -1));
            }}
          >
            previous hosts
          </button>
        )}
        {page?.next && (
          <button
            onClick={() => {
              setPages((p) => [...p, page.next!]);
            }}
          >
            more hosts
          </button>
        )}
      </div>
      {host && (
        <RoomMembership
          key={host.peer_key}
          api={api}
          profile={profile}
          radio={radio}
          host={host}
          role={membership?.role}
          live={live}
          openThread={openThread}
        />
      )}
    </section>
  );
}

function RoomMembership({
  api,
  profile,
  radio,
  host,
  role,
  live,
  openThread,
}: RoomProps & {
  radio: string;
  host: RoomDirectory['hosts'][number];
  role?: keyof typeof roleNames;
  live: boolean;
}) {
  const key = ['meshcord.station.room', profile, radio, host.peer_key].join('.');
  const [operation, setOperation] = useState(() => localStorage.getItem(key) ?? '');
  const [result, setResult] = useState<RoomOperation | null>(null),
    [working, setWorking] = useState(false),
    [failure, setFailure] = useState('');
  const [query, setQuery] = useState(0),
    [watching, setWatching] = useState(false);
  const password = useRef<HTMLInputElement>(null);
  const [storage, setStorage] = useState('once'),
    [clientSaved, setClientSaved] = useState(false),
    [credentialNotice, setCredentialNotice] = useState('');
  useEffect(() => {
    let current = true;
    void api.roomClientCredential(profile, radio, host.peer_key, { kind: 'status' }).then(
      (state) => {
        if (current) setClientSaved(state.saved);
      },
      () => {
        if (current)
          setCredentialNotice('saved passwords are unavailable. enter a password to join once.');
      },
    );
    return () => {
      current = false;
    };
  }, [api, profile, radio, host.peer_key]);
  const clientAction = async (action: RoomClientAction) => {
    setWorking(true);
    setCredentialNotice('');
    setFailure('');
    try {
      const state = await api.roomClientCredential(profile, radio, host.peer_key, action);
      setClientSaved(state.saved);
      if (state.operation_id) {
        localStorage.setItem(key, state.operation_id);
        setOperation(state.operation_id);
      }
      if (action.kind === 'remember' && !state.saved)
        setCredentialNotice('login confirmed. the client could not save this password.');
      if (action.kind === 'migrate')
        setCredentialNotice('password verified on this client. unattended rejoin is off.');
    } catch (cause) {
      // catch-no-log-ok The operator can supply a one-time password when protected storage is locked.
      setCredentialNotice(describeFailure(cause));
    } finally {
      setWorking(false);
    }
  };
  useEffect(() => {
    if (!operation) return;
    let active = true,
      timer: ReturnType<typeof setTimeout> | undefined;
    async function inspect() {
      try {
        const row = await api.roomOperation(profile, operation);
        if (!active) return;
        setResult(row);
        if (!row) {
          setFailure('the station has no receipt for this request. you can submit it again.');
          setWatching(false);
          return;
        }
        setFailure('');
        setWatching(row.state === 'pending');
        if (row.state === 'pending') timer = setTimeout(() => void inspect(), 800);
      } catch (cause) {
        // catch-no-log-ok operation identifiers are recoverable and the operator can check again
        if (active) {
          setFailure(describeFailure(cause));
          setWatching(false);
        }
      }
    }
    void inspect();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [operation, api, profile, query]);
  const act = async (join: boolean, mode?: 'saved' | 'forget') => {
    if (working || watching) return;
    const id = crypto.randomUUID();
    const secret = join ? (password.current?.value ?? '') : undefined;
    if (secret && (new TextEncoder().encode(secret).length > 15 || secret.includes('\0'))) {
      setFailure('password must fit 15 utf-8 bytes');
      return;
    }
    if (password.current) password.current.value = '';
    if (join && !mode && storage === 'client') {
      await clientAction({ kind: 'remember', password: secret ?? '' });
      return;
    }
    setWorking(true);
    setFailure('');
    setResult(null);
    localStorage.setItem(key, id);
    try {
      await api.roomAction(
        profile,
        {
          ...(mode === 'forget'
            ? { kind: 'room.forget' as const }
            : join
              ? {
                  kind: 'room.login' as const,
                  credential_mode:
                    mode === 'saved'
                      ? ('saved' as const)
                      : storage === 'station'
                        ? ('remember' as const)
                        : undefined,
                }
              : { kind: 'room.leave' as const }),
          command_id: id,
          radio_id: radio,
          peer_key: host.peer_key,
        },
        secret,
      );
    } catch (cause) {
      // catch-no-log-ok display admission failures and reconcile against the journal
      setFailure(describeFailure(cause));
    } finally {
      setWorking(false);
      setWatching(true);
      setOperation(id);
    }
  };
  const id = host.conversation_id ?? result?.result?.conversation_id;
  const locked = working || watching || !live || !host.active;
  return (
    <div className="profile-preview">
      <h3>{host.name}</h3>
      <p>
        <code>{host.peer_key}</code>
      </p>
      <p>{live ? (role ? 'joined · ' + roleNames[role] : 'not joined') : 'radio offline'}</p>
      {!role && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void act(true);
          }}
        >
          <label>
            room password
            <input
              ref={password}
              type="password"
              autoComplete="off"
              maxLength={15}
              disabled={locked}
            />
          </label>
          <label>
            password storage
            <select
              value={storage}
              disabled={locked}
              onChange={(event) => {
                setStorage(event.target.value);
              }}
            >
              <option value="once">use once</option>
              <option value="client">remember on this client</option>
              <option value="station">save on station for unattended rejoin</option>
            </select>
          </label>
          <p>use a guest password or leave blank if the host allows guest access.</p>
          <button disabled={locked} className="station-primary">
            join room
          </button>
        </form>
      )}
      {clientSaved && (
        <div className="board-actions">
          {!role && (
            <button disabled={locked} onClick={() => void clientAction({ kind: 'saved' })}>
              join with client password
            </button>
          )}
          <button
            disabled={working || watching}
            onClick={() => void clientAction({ kind: 'forget' })}
          >
            forget client password
          </button>
        </div>
      )}
      {credentialNotice && <p role="status">{credentialNotice}</p>}
      {host.remembered && (
        <div className="board-actions">
          <span>
            the station rejoins this room while the client is closed. moving the password here
            disables unattended rejoin.
          </span>
          <button
            disabled={working || watching}
            onClick={() => void clientAction({ kind: 'migrate' })}
          >
            move station password to this client
          </button>
          {!role && (
            <button disabled={locked} onClick={() => void act(true, 'saved')}>
              join with station password
            </button>
          )}
          <button disabled={working || watching} onClick={() => void act(false, 'forget')}>
            forget station password
          </button>
        </div>
      )}
      {role && (
        <button disabled={locked} onClick={() => void act(false)}>
          leave room
        </button>
      )}
      {id && (
        <button
          onClick={() => {
            openThread(id);
          }}
        >
          open room chat
        </button>
      )}
      {(working || watching) && <p role="status">awaiting room receipt…</p>}
      {result?.state === 'complete' && (
        <p role="status">
          {result.result?.forgotten
            ? 'saved password forgotten'
            : result.result?.remembered === false
              ? 'login confirmed · windows could not save this password'
              : result.result?.joined
                ? 'login confirmed'
                : 'leave confirmed'}
        </p>
      )}
      {result?.state === 'failed' && <p role="alert">{result.message || 'room action failed'}</p>}
      {failure && (
        <p role="alert">
          {failure}{' '}
          {operation && (
            <button
              disabled={working || watching}
              onClick={() => {
                setQuery((q) => q + 1);
              }}
            >
              check receipt
            </button>
          )}
        </p>
      )}
      {operation && (
        <details>
          <summary>operation receipt</summary>
          <code>{operation}</code>
        </details>
      )}
    </div>
  );
}
