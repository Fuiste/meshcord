import { useState } from 'react';

import type { StationDesktopSnapshot } from '../../shared/stationDesktop';
import { conversationGroup as group } from '../../shared/stationProjection';
import { conversationLabel } from './conversationLabel';
import { ConversationMute } from './ConversationMute';
import { messagePreviewText } from './messageAttention';
import { radioChoices } from './radioChoices';
import { RemoveChannelButton } from './RemoveChannelButton';
import { StationIcon } from './StationIcon';
import type { RunCommand } from './StationWorkspace';

type Row = StationDesktopSnapshot['conversations'][number];
const names = { channels: 'channels', direct: 'direct messages', rooms: 'rooms' } as const;
type Group = keyof typeof names;

export function ConversationDirectory({
  profile,
  snapshot,
  rows,
  selected,
  open,
  loadMore,
  busy,
  run,
  openRadios,
  openBoards,
  manageChannel,
}: {
  profile: string;
  snapshot: StationDesktopSnapshot;
  rows: readonly Row[];
  selected?: string;
  open: (conversation: string) => void;
  loadMore?: () => void;
  busy: boolean;
  run: RunCommand;
  openRadios: () => void;
  openBoards: () => void;
  manageChannel: (radio: string, remove?: Row) => void;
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
  const connected = new Set(snapshot.radios.map((radio) => radio.radio_id));
  const primaryDevice = snapshot.devices.find(
    (device) => device.device_id === snapshot.radios[0]?.device_id,
  );
  const collected = new Map<string, Map<Group, Row[]>>();
  const term = filter.trim().toLowerCase();
  if (!term)
    for (const radio of snapshot.radios) collected.set(radio.radio_id, new Map([['channels', []]]));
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
      <label className="station-jump">
        <StationIcon name="search" />
        <input
          aria-label="find a conversation"
          placeholder="jump to a conversation…"
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
          }}
        />
      </label>
      <div className="station-directory-scroll">
        <div className="station-rows">
          {[...collected].map(([radio, groups]) => (
            <section key={radio}>
              {collected.size > 1 && (
                <h3 className="station-directory-radio">
                  {choice.get(radio) ?? radio.slice(0, 12)}
                </h3>
              )}
              {(Object.keys(names) as Group[])
                .filter((kind) => groups.has(kind))
                .map((kind) => {
                  const id = radio + '.' + kind,
                    folded = !term && collapsed.has(id),
                    list = groups.get(kind)!;
                  const total =
                    snapshot.unread_groups?.find(
                      (g) => g.radio_id === radio && g.group_name === kind,
                    )?.unread_count ?? list.reduce((s, c) => s + (c.muted ? 0 : c.unread_count), 0);
                  return (
                    <div key={id}>
                      <div className="station-folder-actions">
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
                          <span aria-hidden className="station-disclosure">
                            <StationIcon name="chevron" />
                          </span>
                          {names[kind]}
                          {folded && total > 0 && <b className="station-count">{total}</b>}
                        </button>
                        {kind === 'channels' && (
                          <button
                            type="button"
                            className="station-icon-button"
                            aria-label={'add channel on ' + (choice.get(radio) ?? radio)}
                            title={
                              connected.has(radio)
                                ? 'add channel'
                                : 'connect this radio to add a channel'
                            }
                            disabled={busy || !connected.has(radio)}
                            onClick={() => {
                              if (folded) toggle(id);
                              manageChannel(radio);
                            }}
                          >
                            <StationIcon name="add" />
                          </button>
                        )}
                      </div>
                      {!folded &&
                        list.map((row) => (
                          <div
                            key={row.conversation_id}
                            className="station-directory-entry"
                            data-muted={row.muted || undefined}
                          >
                            <button
                              className="station-row"
                              aria-current={row.conversation_id === selected ? 'true' : undefined}
                              aria-label={
                                row.name +
                                (row.muted
                                  ? ', muted'
                                  : row.unread_count
                                    ? ', ' + String(row.unread_count) + ' unread'
                                    : '')
                              }
                              onClick={() => {
                                open(row.conversation_id);
                              }}
                            >
                              <span className="station-hash" aria-hidden>
                                <StationIcon
                                  name={
                                    kind === 'channels'
                                      ? 'hash'
                                      : kind === 'rooms'
                                        ? 'rooms'
                                        : 'direct'
                                  }
                                />
                              </span>
                              <span>
                                <strong>{conversationLabel(row.name, kind === 'channels')}</strong>
                                <small>
                                  {row.muted ? 'muted · ' : ''}
                                  {row.preview
                                    ? messagePreviewText(row.preview)
                                    : choice.get(radio) || radio.slice(0, 12)}
                                </small>
                              </span>
                              {!row.muted && row.unread_count > 0 && (
                                <b className="station-count">{row.unread_count}</b>
                              )}
                            </button>
                            <ConversationMute
                              conversation={row}
                              disabled={busy}
                              run={run}
                              directory
                            />
                            <RemoveChannelButton
                              channel={row}
                              connected={connected.has(radio)}
                              busy={busy}
                              directory
                              onClick={() => {
                                manageChannel(radio, row);
                              }}
                            />
                          </div>
                        ))}
                    </div>
                  );
                })}
            </section>
          ))}
        </div>
        {!rows.length && !snapshot.radios.length && (
          <p className="station-caption">connect a companion to load its channels.</p>
        )}
        {!!rows.length && !collected.size && (
          <p className="station-caption">no matches on the loaded pages</p>
        )}
        {loadMore && (
          <button disabled={busy} onClick={loadMore}>
            more conversations
          </button>
        )}
        {!term && (
          <button className="station-directory-link" onClick={openBoards}>
            <StationIcon name="boards" />
            open boards
          </button>
        )}
      </div>
      <button
        className="station-radio-footer"
        onClick={openRadios}
        aria-label="open station radios"
      >
        <span className="station-radio-mark">
          <StationIcon name="radio" />
        </span>
        <span>
          <strong>{snapshot.radios[0]?.name || profile}</strong>
          <small>
            {primaryDevice
              ? 'local station · ' +
                (primaryDevice.transport === 'serial' ? 'usb' : (primaryDevice.transport ?? 'tcp'))
              : 'local station'}
          </small>
        </span>
        <StationIcon name="chevron" />
      </button>
    </aside>
  );
}
