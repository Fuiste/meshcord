import { useState } from 'react';

import type { StationDesktopSnapshot } from '../../shared/stationDesktop';
import { radioChoices } from './radioChoices';

type Row = StationDesktopSnapshot['conversations'][number];
const names = { channels: 'channels', direct: 'direct messages', rooms: 'rooms' } as const;
type Group = keyof typeof names;
const group = (row: Row): Group =>
  row.kind === 'channel' || !row.kind ? 'channels' : row.peer_type === 3 ? 'rooms' : 'direct';

export function ConversationDirectory({
  profile,
  snapshot,
  rows,
  selected,
  open,
  loadMore,
  busy,
}: {
  profile: string;
  snapshot: StationDesktopSnapshot;
  rows: readonly Row[];
  selected?: string;
  open: (conversation: string) => void;
  loadMore?: () => void;
  busy: boolean;
}) {
  const [filter, setFilter] = useState('');
  const key = 'meshcord.station.directory.' + profile;
  const [collapsed, setCollapsed] = useState<Set<string>>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      return new Set(
        Array.isArray(saved)
          ? saved.filter((item): item is string => typeof item === 'string')
          : [],
      );
    } catch {
      // catch-no-log-ok invalid view preferences fall back to expanded groups
      return new Set();
    }
  });
  const toggle = (id: string) => {
    const state = new Set(collapsed);
    if (state.has(id)) state.delete(id);
    else state.add(id);
    localStorage.setItem(key, JSON.stringify([...state]));
    setCollapsed(state);
  };
  const choice = radioChoices(snapshot);
  const collected = new Map<string, Map<Group, Row[]>>();
  const term = filter.trim().toLowerCase();
  for (const row of rows) {
    if (term && !row.name.toLowerCase().includes(term)) continue;
    const host = collected.get(row.radio_id) ?? new Map<Group, Row[]>();
    const kind = group(row);
    if (!host.has(kind)) host.set(kind, []);
    host.get(kind)!.push(row);
    collected.set(row.radio_id, host);
  }
  if (!term)
    for (const summary of snapshot.unread_groups ?? []) {
      const host = collected.get(summary.radio_id) ?? new Map<Group, Row[]>();
      if (!host.has(summary.group_name)) host.set(summary.group_name, []);
      collected.set(summary.radio_id, host);
    }
  return (
    <aside aria-label="conversations" className="station-directory">
      <h2>conversations</h2>
      <input
        aria-label="find a conversation"
        placeholder="find a conversation…"
        value={filter}
        onChange={(event) => {
          setFilter(event.target.value);
        }}
      />
      <div className="station-rows">
        {[...collected].map(([radio, groups]) => (
          <section key={radio}>
            {collected.size > 1 && (
              <h3 className="station-directory-radio">{choice.get(radio) ?? radio.slice(0, 12)}</h3>
            )}
            {(Object.keys(names) as Group[])
              .filter((kind) => groups.has(kind))
              .map((kind) => {
                const id = radio + '.' + kind,
                  folded = !term && collapsed.has(id),
                  list = groups.get(kind)!;
                const total =
                  snapshot.unread_groups?.find((g) => g.radio_id === radio && g.group_name === kind)
                    ?.unread_count ?? list.reduce((s, c) => s + (c.muted ? 0 : c.unread_count), 0);
                return (
                  <div key={id}>
                    <button
                      className="station-folder"
                      aria-expanded={!folded}
                      aria-label={
                        names[kind] + (folded && total ? ', ' + String(total) + ' unread' : '')
                      }
                      onClick={() => {
                        toggle(id);
                      }}
                    >
                      <span aria-hidden>{folded ? '▸' : '▾'}</span>
                      {names[kind]}
                      {folded && total > 0 && <b className="station-count">{total}</b>}
                    </button>
                    {!folded &&
                      list.map((row) => (
                        <button
                          className="station-row"
                          key={row.conversation_id}
                          aria-current={row.conversation_id === selected ? 'true' : undefined}
                          data-muted={row.muted || undefined}
                          aria-label={
                            row.name +
                            (row.muted ? ', muted' : '') +
                            (row.unread_count ? ', ' + String(row.unread_count) + ' unread' : '')
                          }
                          onClick={() => {
                            open(row.conversation_id);
                          }}
                        >
                          <span className="station-hash" aria-hidden>
                            {kind === 'channels' ? '#' : kind === 'rooms' ? '⌂' : '@'}
                          </span>
                          <span>
                            <strong>{row.name || 'unnamed conversation'}</strong>
                            <small>
                              {row.muted ? 'muted · ' : ''}
                              {row.preview || choice.get(radio) || radio.slice(0, 12)}
                            </small>
                          </span>
                          {row.unread_count > 0 && (
                            <b className="station-count">{row.unread_count}</b>
                          )}
                        </button>
                      ))}
                  </div>
                );
              })}
          </section>
        ))}
      </div>
      {!rows.length && <p className="station-caption">connect a companion to load its channels.</p>}
      {!!rows.length && !collected.size && (
        <p className="station-caption">no matches on the loaded pages</p>
      )}
      {loadMore && (
        <button disabled={busy} onClick={loadMore}>
          more conversations
        </button>
      )}
    </aside>
  );
}
