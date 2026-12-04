import './stationNetwork.css';

import { useEffect, useMemo, useState } from 'react';

import type { DesktopContact, MapBounds, StationContactPage } from '../../shared/stationContacts';
import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import { ExportSelectionButton } from './ExportSelectionButton';
import { StationContactPermissions } from './StationContactPermissions';
import { StationMapDetail } from './StationMapDetail';
import { StationPeople } from './StationPeople';
import { StationRepeater } from './StationRepeater';

const peerTypes: Record<number, string> = {
  0: 'unknown',
  1: 'companion',
  2: 'repeater',
  3: 'room',
  4: 'sensor',
};
const when = (seconds: number) =>
  seconds > 0
    ? new Date(seconds * 1000).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'unreported';
const location = (p: DesktopContact) =>
  p.latitude === null || p.longitude === null
    ? 'unreported'
    : Math.abs(p.latitude).toFixed(3) +
      '° ' +
      (p.latitude < 0 ? 's' : 'n') +
      ', ' +
      Math.abs(p.longitude).toFixed(3) +
      '° ' +
      (p.longitude < 0 ? 'w' : 'e');
const fail = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
    : 'directory request failed';
const title = (peer: DesktopContact) => peer.name || peer.public_key.slice(0, 12);
interface Props {
  initialTab?: 'contacts' | 'friends' | 'cards' | 'roster';
  api: StationDesktopApi;
  profile: string;
  snapshot: StationDesktopSnapshot;
  radioId?: string;
  mode: 'network' | 'map';
  onOpenConversation: (id: string) => void;
}

export function StationNetwork({
  api,
  profile,
  snapshot,
  radioId,
  mode,
  initialTab = 'contacts',
  onOpenConversation,
}: Props) {
  const radios = useMemo(() => {
    const all = new Map<string, string>();
    for (const c of snapshot.conversations) all.set(c.radio_id, c.radio_id.slice(0, 12));
    for (const device of snapshot.devices)
      if (device.radio_id) all.set(device.radio_id, device.radio_id.slice(0, 12));
    for (const r of snapshot.radios) all.set(r.radio_id, r.name || r.radio_id.slice(0, 12));
    return [...all].map(([id, name]) => ({ id, name }));
  }, [snapshot]);
  const [choice, setChoice] = useState('');
  const [tab, setTab] = useState(initialTab);
  const active = [choice, radioId, radios[0]?.id].find((id) => radios.some((r) => r.id === id));
  const connected = snapshot.radios.some((r) => r.radio_id === active);
  return (
    <main className="station-network">
      <header className="station-net-header">
        <div>
          <h1>{mode === 'network' ? 'network' : 'map'}</h1>
          <p>{mode === 'network' ? 'contact directory' : 'reported station positions'}</p>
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
              {item === 'cards' ? 'contact cards' : item}
            </button>
          ))}
        </nav>
      )}
      {mode === 'network' && tab !== 'contacts' ? (
        <StationPeople
          key={profile + (active ?? '') + tab}
          api={api}
          profile={profile}
          radio={active}
          tab={tab}
          revision={snapshot.cursor}
          openThread={onOpenConversation}
        />
      ) : active ? (
        <Directory
          key={profile + active + mode}
          {...{ api, profile, mode, onOpenConversation, connected }}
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
}: Pick<Props, 'api' | 'profile' | 'mode' | 'onOpenConversation'> & {
  radio: string;
  revision: string | null;
  connected: boolean;
}) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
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
  const requestKey = JSON.stringify([radio, mode, query, bounds, before, refresh, revision]);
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
        after: before,
        located: mode === 'map',
        bounds: mode === 'map' ? bounds : undefined,
      })
      .then((result) => {
        if (!live) return;
        setPage(result);
        setFailure('');
        setSelected((old) => result.contacts.find((c) => c.public_key === old?.public_key));
      })
      .catch((error: unknown) => {
        if (live) setFailure(fail(error));
      })
      .finally(() => {
        if (live) setSettled(requestKey);
      });
    return () => {
      live = false;
    };
  }, [api, profile, radio, mode, query, bounds, before, requestKey]);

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
      setFailure(fail(error));
    } finally {
      setRefreshing(false);
    }
  }
  async function open(peer: DesktopContact) {
    setOpening(true);
    setFailure('');
    try {
      let id = peer.conversation_id;
      if (!id) {
        await api.command(profile, {
          kind: 'chat.open_direct',
          command_id: crypto.randomUUID(),
          radio_id: radio,
          peer_key: peer.public_key,
        });
        const result = await api.contacts(profile, radio, { search: peer.public_key });
        id = result.contacts.find((p) => p.public_key === peer.public_key)?.conversation_id ?? null;
      }
      if (!id) throw new Error('contact was removed before the conversation opened');
      onOpenConversation(id);
    } catch (error) {
      // catch-no-log-ok the network workspace renders the failure inline.
      setFailure(fail(error));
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
            ? String(page.total) + ' contacts · ' + String(page.located) + ' located'
            : 'loading directory…'}
        </span>
        <span>
          {connected ? 'connected' : 'offline directory'}
          {page?.updated_at ? ' · refreshed ' + when(page.updated_at / 1000) : ''}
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
          <caption>{map ? 'positions in view' : 'contacts on this radio'}</caption>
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
                    {title(peer)}
                  </button>
                  <small>{peer.public_key.slice(0, 12)}</small>
                </td>
                <td>{peerTypes[peer.type] ?? 'unknown'}</td>
                <td>{map ? location(peer) : when(peer.last_advert_seconds)}</td>
                <td>
                  <button
                    type="button"
                    disabled={opening}
                    aria-label={'open conversation with ' + title(peer)}
                    onClick={() => void open(peer)}
                  >
                    chat
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {page?.contacts.length === 0 && !loading && (
          <p className="station-net-empty">
            {query
              ? 'no contacts match this search.'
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
        <section className="station-net-detail" aria-label="selected station">
          <div>
            <h2>{title(selected)}</h2>
            <button
              type="button"
              onClick={() => {
                setSelected(undefined);
              }}
            >
              close details
            </button>
          </div>
          <dl>
            <dt>public key</dt>
            <dd>{selected.public_key}</dd>
            <dt>reported position</dt>
            <dd>{location(selected)}</dd>
            <dt>last advert</dt>
            <dd>{when(selected.last_advert_seconds)}</dd>
          </dl>
          <StationContactPermissions
            key={radio + selected.public_key}
            api={api}
            profile={profile}
            radio={radio}
            peer={selected}
            connected={connected}
            refresh={() => {
              setRefresh((n) => n + 1);
            }}
          />
          {selected.latitude !== null && selected.longitude !== null && (
            <ExportSelectionButton
              key={selected.public_key}
              api={api}
              profile={profile}
              target={{ kind: 'waypoint', radio, id: selected.public_key }}
            />
          )}
          {selected.type === 2 && (
            <StationRepeater
              key={radio + selected.public_key}
              api={api}
              profile={profile}
              radio={radio}
              peer={selected.public_key}
              connected={connected}
            />
          )}
        </section>
      )}
    </>
  );
}
