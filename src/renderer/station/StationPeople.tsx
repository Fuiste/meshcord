import './people.css';

import { useEffect, useRef, useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import type { DirectoryCommand, Friends, Member, Members } from '../../shared/stationDirectory';
import { describeFailure } from './StationWorkspace';

type Intent<T> = T extends DirectoryCommand ? Omit<T, 'command_id'> : never;
type Run = (intent: Intent<DirectoryCommand>) => Promise<boolean>;
interface Props {
  api: StationDesktopApi;
  profile: string;
  radio?: string;
  tab: 'friends' | 'cards' | 'roster';
  revision: string;
  inspect: (key: string) => void;
  openThread: (id: string) => void;
}
export function StationPeople({ api, profile, radio, tab, revision, openThread, inspect }: Props) {
  const [members, setMembers] = useState<Members | null>(null),
    [friends, setFriends] = useState<Friends | null>(null);
  const [after, setAfter] = useState<string | number | undefined>(),
    [peer, setPeer] = useState('');
  const [selected, setSelected] = useState<number | null>(null),
    [creating, setCreating] = useState(false);
  const [error, setError] = useState(''),
    [refresh, setRefresh] = useState(0),
    [working, setWorking] = useState(false);
  const ids = useRef(new Map<string, string>());
  const lock = useRef(false);
  useEffect(() => {
    let current = true;
    if (tab === 'friends') {
      if (radio)
        void api.friends(profile, radio, typeof after === 'string' ? after : undefined).then(
          (x) => {
            if (current) {
              setFriends(x);
              setError('');
            }
          },
          (e: unknown) => {
            if (current) setError(describeFailure(e));
          },
        );
    } else
      void api.team(profile, tab === 'roster', typeof after === 'number' ? after : undefined).then(
        (x) => {
          if (current) {
            setMembers(x);
            setError('');
          }
        },
        (e: unknown) => {
          if (current) setError(describeFailure(e));
        },
      );
    return () => {
      current = false;
    };
  }, [api, profile, radio, tab, after, revision, refresh]);
  const run: Run = async (intent) => {
    if (lock.current) return false;
    lock.current = true;
    setWorking(true);
    setError('');
    const signature = JSON.stringify(intent),
      id = ids.current.get(signature) ?? crypto.randomUUID();
    ids.current.set(signature, id);
    try {
      await api.command(profile, { ...intent, command_id: id });
      ids.current.delete(signature);
      setRefresh((n) => n + 1);
      return true;
    } catch (cause) {
      // catch-no-log-ok the operator sees the station's failure in the directory.
      setError(describeFailure(cause));
      return false;
    } finally {
      lock.current = false;
      setWorking(false);
    }
  };
  async function chat(item: Friends['friends'][number]) {
    try {
      if (item.conversation_id) {
        openThread(item.conversation_id);
        return;
      }
      await api.command(profile, {
        kind: 'chat.open_direct',
        command_id: crypto.randomUUID(),
        radio_id: item.radio_id,
        peer_key: item.peer_key,
      });
      const result = await api.contacts(profile, item.radio_id, { search: item.peer_key });
      const thread = result.contacts.find(
        (row) => row.public_key === item.peer_key,
      )?.conversation_id;
      if (thread) openThread(thread);
    } catch (cause) {
      // catch-no-log-ok the operator sees why the direct thread could not open.
      setError(describeFailure(cause));
    }
  }
  const member = members?.members.find((row) => row.unit_id === selected);
  return (
    <section className="station-people" aria-label={tab}>
      {error && <p role="alert">{error}</p>}
      {tab === 'friends' ? (
        <>
          <h2>favorites</h2>
          {radio ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run({
                  kind: 'friend.set',
                  radio_id: radio,
                  peer_key: peer,
                  pinned: true,
                }).then((ok) => {
                  if (ok) setPeer('');
                });
              }}
            >
              <label>
                contact public key
                <input
                  required
                  pattern="[a-f0-9]{64}"
                  value={peer}
                  onChange={(e) => {
                    setPeer(e.target.value);
                  }}
                />
              </label>
              <button disabled={working}>add favorite</button>
            </form>
          ) : (
            <p>choose a radio to view its favorites.</p>
          )}
          {friends?.friends.length === 0 && <p>no favorites saved for this radio.</p>}
          <ul>
            {friends?.friends.map((item) => (
              <li key={item.peer_key}>
                <div>
                  <button
                    className="station-net-peer"
                    onClick={() => {
                      inspect(item.peer_key);
                    }}
                  >
                    {item.name || item.peer_key.slice(0, 12)}
                  </button>
                  <small>{item.peer_key}</small>
                </div>
                <button onClick={() => void chat(item)}>
                  open chat{item.unread_count ? ' · ' + String(item.unread_count) : ''}
                </button>
                <button
                  disabled={working}
                  onClick={() =>
                    void run({
                      kind: 'friend.set',
                      radio_id: item.radio_id,
                      peer_key: item.peer_key,
                      pinned: false,
                    })
                  }
                >
                  remove
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <header>
            <h2>{tab === 'roster' ? 'team roster' : 'contact cards'}</h2>
            {tab === 'cards' && (
              <button
                onClick={() => {
                  setCreating(true);
                  setSelected(null);
                }}
              >
                new card
              </button>
            )}
          </header>
          {members?.members.length === 0 && (
            <p>
              {tab === 'roster'
                ? 'add a linked radio to the roster from its contact card.'
                : 'no contact cards saved.'}
            </p>
          )}
          <ul>
            {members?.members.map((row) => (
              <li key={row.unit_id}>
                <button
                  className="person-row"
                  onClick={() => {
                    setSelected(row.unit_id);
                    setCreating(false);
                  }}
                >
                  <strong>{row.callsign}</strong>
                  <small>
                    unit {row.unit_id}
                    {row.role ? ' · ' + row.role : ''}
                    {row.is_self ? ' · me' : ''}
                  </small>
                </button>
                <span>{row.links.length} linked</span>
              </li>
            ))}
          </ul>
          {(creating || member) && (
            <MemberEditor
              key={member ? String(member.unit_id) + '-' + String(member.revision) : 'new'}
              member={member}
              radio={radio}
              working={working}
              run={run}
              close={() => {
                setSelected(null);
                setCreating(false);
              }}
              saved={(id) => {
                setCreating(false);
                setSelected(id);
              }}
            />
          )}
        </>
      )}
      <div className="people-pages">
        {after !== undefined && (
          <button
            onClick={() => {
              setAfter(undefined);
            }}
          >
            first page
          </button>
        )}
        {(tab === 'friends' ? friends?.next : members?.next) != null && (
          <button
            onClick={() => {
              setAfter((tab === 'friends' ? friends?.next : members?.next) ?? undefined);
            }}
          >
            next page
          </button>
        )}
      </div>
    </section>
  );
}
function MemberEditor({
  member,
  radio,
  working,
  run,
  close,
  saved,
}: {
  member?: Member;
  radio?: string;
  working: boolean;
  run: Run;
  close: () => void;
  saved: (id: number) => void;
}) {
  const [unit, setUnit] = useState(String(member?.unit_id ?? '')),
    [name, setName] = useState(member?.callsign ?? ''),
    [role, setRole] = useState(member?.role ?? '');
  const [self, setSelf] = useState(member?.is_self ?? false),
    [key, setKey] = useState(''),
    [roster, setRoster] = useState(true),
    [deleting, setDeleting] = useState(false);
  return (
    <section className="member-edit">
      <header>
        <h3>{member ? member.callsign : 'new contact card'}</h3>
        <button onClick={close}>close</button>
      </header>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void run({
            kind: 'team.save',
            unit_id: Number(unit),
            callsign: name,
            role,
            is_self: self,
            expected_revision: member?.revision ?? 0,
          }).then((ok) => {
            if (ok) saved(Number(unit));
          });
        }}
      >
        <label>
          unit id
          <input
            type="number"
            min={1}
            max={65535}
            required
            disabled={!!member}
            value={unit}
            onChange={(e) => {
              setUnit(e.target.value);
            }}
          />
        </label>
        <label>
          callsign
          <input
            required
            maxLength={64}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
            }}
          />
        </label>
        <label>
          role
          <input
            maxLength={32}
            value={role}
            onChange={(e) => {
              setRole(e.target.value);
            }}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={self}
            onChange={(e) => {
              setSelf(e.target.checked);
            }}
          />{' '}
          my card
        </label>
        <button disabled={working}>save card</button>
      </form>
      {member && (
        <>
          <h4>linked radios</h4>
          <ul>
            {member.links.map((link) => (
              <li key={link.radio_id + link.peer_key}>
                <div>
                  <strong>{link.name}</strong>
                  <small>{link.peer_key}</small>
                </div>
                <label>
                  <input
                    type="checkbox"
                    disabled={working}
                    checked={link.on_roster}
                    onChange={(e) =>
                      void run({
                        kind: 'team.link',
                        unit_id: member.unit_id,
                        radio_id: link.radio_id,
                        peer_key: link.peer_key,
                        expected_revision: member.revision,
                        on_roster: e.target.checked,
                      })
                    }
                  />{' '}
                  roster
                </label>
                <button
                  disabled={working}
                  onClick={() =>
                    void run({
                      kind: 'team.unlink',
                      unit_id: member.unit_id,
                      radio_id: link.radio_id,
                      peer_key: link.peer_key,
                      expected_revision: member.revision,
                    })
                  }
                >
                  unlink
                </button>
              </li>
            ))}
          </ul>
          {radio && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void run({
                  kind: 'team.link',
                  unit_id: member.unit_id,
                  radio_id: radio,
                  peer_key: key,
                  on_roster: roster,
                  expected_revision: member.revision,
                });
              }}
            >
              <label>
                link contact public key
                <input
                  pattern="[a-f0-9]{64}"
                  required
                  value={key}
                  onChange={(e) => {
                    setKey(e.target.value);
                  }}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={roster}
                  onChange={(e) => {
                    setRoster(e.target.checked);
                  }}
                />{' '}
                include on roster
              </label>
              <button disabled={working}>link contact</button>
            </form>
          )}
          <button
            disabled={working}
            onClick={() => {
              if (!deleting) {
                setDeleting(true);
                return;
              }
              void run({
                kind: 'team.remove',
                unit_id: member.unit_id,
                expected_revision: member.revision,
              }).then((ok) => {
                if (ok) close();
              });
            }}
          >
            {deleting ? 'confirm delete card' : 'delete card'}
          </button>
        </>
      )}
    </section>
  );
}
