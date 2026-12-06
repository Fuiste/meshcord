import './stationNetwork.css';

import { useEffect, useMemo, useState } from 'react';

import type { DesktopContact, MapBounds, StationContactPage } from '../../shared/stationContacts';
import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import { describeFailure } from './describeFailure';
import { nodeKind, nodeLocation, nodeName, nodeTime, openNodeChat } from './nodeDirectory';
import { NodeWatchlist } from './NodeWatchlist';
import { StationAvatar } from './StationAvatar';
import { StationMapDetail } from './StationMapDetail';
import { StationNodeInspector } from './StationNodeInspector';
import { StationPeople } from './StationPeople';

interface Props {
  initialTab?: 'contacts' | 'friends' | 'cards' | 'roster';
  api: StationDesktopApi;
  profile: string;
  snapshot: StationDesktopSnapshot;
  radioId?: string;
  mode: 'network' | 'map';
  onOpenConversation: (id: string) => void;
  onOpenRoom: (radio: string, peer: string) => void;
}

export function StationNetwork({
  api,
  profile,
  snapshot,
  radioId,
  mode,
  initialTab = 'contacts',
  onOpenConversation,
  onOpenRoom,
}: Props) {
  const radios = useMemo(() => {
    const all = new Map<string, string>();
    for (const id of snapshot.directory_radios ?? []) all.set(id, id.slice(0, 12));
    for (const c of snapshot.conversations) all.set(c.radio_id, c.radio_id.slice(0, 12));
    for (const device of snapshot.devices)
      if (device.radio_id) all.set(device.radio_id, device.radio_id.slice(0, 12));
    for (const r of snapshot.radios) all.set(r.radio_id, r.name || r.radio_id.slice(0, 12));
    return [...all].map(([id, name]) => ({ id, name }));
  }, [snapshot]);
  const [choice, setChoice] = useState('');
  const [tab, setTab] = useState(initialTab);
  const active = [choice, radioId, radios[0]?.id].find((id) => radios.some((r) => r.id === id));
  const nodeRevision = String(snapshot.node_revision ?? 0);
  const connected = snapshot.radios.some((r) => r.radio_id === active);
  return (
    <main className="station-network">
      <header className="station-net-header">
        <div>
          <h1>{mode === 'network' ? 'network' : 'map'}</h1>
          <p>{mode === 'network' ? 'station directory' : 'reported station positions'}</p>
        </div>
        <label>
          radio{' '}
          <select
            aria-label="directory radio"
            value={active ?? ''}
            onChange={(e) => {
              setChoice(e.target.value);
            }}
          >
            {radios.length ? (
              radios.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))
            ) : (
              <option value="">no radio</option>
            )}
          </select>
        </label>
      </header>
      {mode === 'network' && (
        <nav aria-label="network sections" className="network-sections">
          {(['contacts', 'friends', 'cards', 'roster'] as const).map((item) => (
            <button
              key={item}
              aria-pressed={tab === item}
              onClick={() => {
                setTab(item);
              }}
            >
              {item === 'cards'
                ? 'contact cards'
                : item === 'friends'
                  ? 'favorites · watchlist'
                  : item}
            </button>
          ))}
        </nav>
      )}
      {mode === 'network' && tab === 'friends' && active ? (
        <NodeWatchlist
          key={profile + active}
          api={api}
          profile={profile}
          radio={active}
          connected={connected}
          directoryRevision={snapshot.directory_revision ?? ''}
          nodeRevision={nodeRevision}
          unreadRevision={JSON.stringify(
            snapshot.unread_groups
              ?.filter((group) => group.radio_id === active && group.group_name !== 'channels')
              .map((group) => [group.group_name, group.unread_count]) ?? [],
          )}
          onOpenConversation={onOpenConversation}
          onOpenRoom={onOpenRoom}
        />
      ) : mode === 'network' && (tab === 'cards' || tab === 'roster') ? (
        <StationPeople
          key={profile + (active ?? '') + tab}
          api={api}
          profile={profile}
          radio={active}
          tab={tab}
          revision={snapshot.cursor}
        />
      ) : active ? (
        <Directory
          key={profile + active + mode}
          {...{ api, profile, mode, onOpenConversation, onOpenRoom, connected, nodeRevision }}
          radio={active}
          revision={snapshot.directory_revision ?? null}
        />
      ) : mode === 'map' ? (
        <StationMapDetail
          api={api}
          profile={profile}
          contacts={[]}
          extent={null}
          selected={undefined}
          onBounds={() => {}}
          onSelect={() => {}}
          fitVersion={0}
        />
      ) : (
        <p className="station-net-empty">connect a radio to import its contact directory.</p>
      )}
    </main>
  );
}

function Directory({
  api,
  profile,
  radio,
  revision,
  mode,
  connected,
  onOpenConversation,
  onOpenRoom,
  nodeRevision,
}: Pick<Props, 'api' | 'profile' | 'mode' | 'onOpenConversation' | 'onOpenRoom'> & {
  radio: string;
  revision: string | null;
  connected: boolean;
  nodeRevision: string;
}) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [type, setType] = useState<number>();
  const [inventory, setInventory] = useState<'radio' | 'archive' | 'heard'>();
  const [bounds, setBounds] = useState<MapBounds | undefined>();
  const [tokens, setTokens] = useState<string[]>([]);
  const [page, setPage] = useState<StationContactPage | null>(null);
  const [selected, setSelected] = useState<DesktopContact>();
  const [failure, setFailure] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [opening, setOpening] = useState(false);
  const [settled, setSettled] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [fit, setFit] = useState(0);
  const before = tokens.at(-1);
  const requestKey = JSON.stringify([
    radio,
    mode,
    query,
    type,
    inventory,
    bounds,
    before,
    refresh,
    revision,
  ]);
  const loading = settled !== requestKey;
  useEffect(() => {
    const id = setTimeout(() => {
      setQuery(search.trim());
      setTokens([]);
    }, 180);
    return () => {
      clearTimeout(id);
    };
  }, [search]);
  useEffect(() => {
    let live = true;
    void api
      .contacts(profile, radio, {
        search: query,
        type,
        inventory,
        after: before,
        located: mode === 'map',
        bounds: mode === 'map' ? bounds : undefined,
      })
      .then((result) => {
        if (!live) return;
        setPage(result);
        setFailure('');
        setSelected((old) => result.contacts.find((c) => c.public_key === old?.public_key) ?? old);
      })
      .catch((error: unknown) => {
        if (live) setFailure(describeFailure(error));
      })
      .finally(() => {
        if (live) setSettled(requestKey);
      });
    return () => {
      live = false;
    };
  }, [api, profile, radio, mode, query, type, inventory, bounds, before, requestKey]);

  function onBounds(next: MapBounds) {
    setBounds((old) => (old?.every((n, i) => n === next[i]) ? old : next));
    setTokens((old) => (old.length ? [] : old));
  }
  async function sync() {
    setRefreshing(true);
    setFailure('');
    try {
      await api.command(profile, {
        kind: 'contacts.refresh',
        radio_id: radio,
        command_id: crypto.randomUUID(),
      });
      setTokens([]);
      setRefresh((n) => n + 1);
    } catch (error) {
      // catch-no-log-ok the network workspace renders the failure inline.
      setFailure(describeFailure(error));
    } finally {
      setRefreshing(false);
    }
  }
  async function open(peer: DesktopContact) {
    setOpening(true);
    setFailure('');
    try {
      const id = await openNodeChat(api, profile, radio, peer.public_key, peer.conversation_id);
      onOpenConversation(id);
    } catch (error) {
      // catch-no-log-ok the network workspace renders the failure inline.
      setFailure(describeFailure(error));
    } finally {
      setOpening(false);
    }
  }
  const map = mode === 'map';
  return (
    <>
      <div className="station-net-tools">
        <label className="station-net-search">
          <span>search contacts</span>
          <input
            type="search"
            maxLength={128}
            placeholder="name or public key"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
            }}
          />
        </label>
        <label className="node-filter">
          node type
          <select
            value={type ?? ''}
            onChange={(e) => {
              setType(e.target.value === '' ? undefined : Number(e.target.value));
              setTokens([]);
            }}
          >
            <option value="">all types</option>
            {[1, 2, 3, 4, 0].map((id) => (
              <option value={id} key={id}>
                {nodeKind(id)}
              </option>
            ))}
          </select>
        </label>
        <label className="node-filter">
          inventory
          <select
            value={inventory ?? ''}
            onChange={(e) => {
              const value = e.target.value;
              setInventory(
                value === 'radio' || value === 'archive' || value === 'heard' ? value : undefined,
              );
              setTokens([]);
            }}
          >
            <option value="">all contacts</option>
            <option value="radio">on radio</option>
            <option value="archive">archive only</option>
            <option value="heard">heard locally</option>
          </select>
        </label>
        {map && (
          <button
            type="button"
            disabled={!page?.extent}
            onClick={() => {
              setFit((n) => n + 1);
            }}
          >
            fit stations
          </button>
        )}
        <button type="button" disabled={!connected || refreshing} onClick={() => void sync()}>
          {refreshing ? 'refreshing…' : 'refresh from radio'}
        </button>
      </div>
      <div className="station-net-meta" role="status">
        <span>
          {page
            ? String(page.total) +
              ' contacts · ' +
              String(page.located) +
              ' located' +
              (page.on_radio === undefined
                ? ''
                : ' · ' + String(page.on_radio) + ' in radio inventory')
            : 'loading directory…'}
        </span>
        <span>
          {connected ? 'connected' : 'offline directory'}
          {page?.updated_at ? ' · refreshed ' + nodeTime(page.updated_at / 1000) : ''}
        </span>
      </div>
      {failure && (
        <p className="station-error" role="alert">
          {failure}
        </p>
      )}
      {map && (
        <StationMapDetail
          api={api}
          profile={profile}
          contacts={page?.contacts ?? []}
          extent={page?.extent ?? null}
          selected={selected}
          onBounds={onBounds}
          onSelect={setSelected}
          fitVersion={fit}
        />
      )}
      <div className="station-net-list" aria-busy={loading}>
        <table>
          <caption>{map ? 'positions in view' : 'known stations'}</caption>
          <thead>
            <tr>
              <th scope="col">station</th>
              <th scope="col">type</th>
              <th scope="col">{map ? 'position' : 'last advert'}</th>
              <th scope="col">
                <span className="station-net-sr">actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {page?.contacts.map((peer) => (
              <tr
                key={peer.public_key}
                onClick={() => {
                  setSelected(peer);
                }}
                className={
                  selected?.public_key === peer.public_key ? 'station-net-selected' : undefined
                }
              >
                <td>
                  <button
                    className="station-net-peer"
                    type="button"
                    onClick={() => {
                      setSelected(peer);
                    }}
                    aria-pressed={selected?.public_key === peer.public_key}
                  >
                    <StationAvatar identity={peer.public_key} />
                    {nodeName(peer)}
                    {peer.favorite && <span aria-label="favorite"> ★</span>}
                  </button>
                  <small>{peer.public_key.slice(0, 12)}</small>
                </td>
                <td>{nodeKind(peer.type)}</td>
                <td>{map ? nodeLocation(peer) : nodeTime(peer.last_advert_seconds)}</td>
                <td>
                  <button
                    type="button"
                    disabled={opening}
                    aria-label={
                      (peer.type === 3
                        ? 'open room '
                        : peer.type === 1 || peer.conversation_id
                          ? 'open conversation with '
                          : 'inspect ') + nodeName(peer)
                    }
                    onClick={(event) => {
                      event.stopPropagation();
                      if (peer.type === 3) onOpenRoom(radio, peer.public_key);
                      else if (peer.type === 1 || peer.conversation_id) void open(peer);
                      else setSelected(peer);
                    }}
                  >
                    {peer.type === 3
                      ? 'room'
                      : peer.type === 1 || peer.conversation_id
                        ? 'chat'
                        : 'inspect'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {page?.contacts.length === 0 && !loading && (
          <p className="station-net-empty">
            {query || type !== undefined || inventory
              ? 'no contacts match these filters.'
              : map
                ? 'no reported positions in this view.'
                : 'no contacts in the retained directory.'}
          </p>
        )}
      </div>
      {(page?.next || tokens.length > 0) && (
        <nav className="station-net-paging" aria-label="contact pages">
          <button
            type="button"
            disabled={!tokens.length || loading}
            onClick={() => {
              setTokens((old) => old.slice(0, -1));
            }}
          >
            previous
          </button>
          <span>page {tokens.length + 1}</span>
          <button
            type="button"
            disabled={!page?.next || loading}
            onClick={() => {
              if (page?.next) setTokens((old) => [...old, page.next!]);
            }}
          >
            next
          </button>
        </nav>
      )}
      {selected && (
        <StationNodeInspector
          key={selected.public_key}
          {...{ api, profile, radio, connected, onOpenConversation, onOpenRoom }}
          modal={!map}
          peer={selected}
          contact={selected}
          revision={nodeRevision}
          close={() => {
            setSelected(undefined);
          }}
          onContactChange={(verified) => {
            setRefresh((n) => n + 1);
            const key = selected.public_key;
            if (verified) {
              setSelected((old) => (old?.public_key === key ? verified : old));
              return;
            }
            void api.contacts(profile, radio, { search: key }).then(
              (result) => {
                const fresh = result.contacts.find((p) => p.public_key === key);
                if (fresh) setSelected((old) => (old?.public_key === key ? fresh : old));
              },
              (cause: unknown) => {
                setFailure(describeFailure(cause));
              },
            );
          }}
          onPinsChange={() => {}}
          onFavoriteChange={(favorite) => {
            setSelected((old) =>
              old?.public_key === selected.public_key ? { ...old, favorite } : old,
            );
            setRefresh((n) => n + 1);
          }}
        />
      )}
    </>
  );
}
