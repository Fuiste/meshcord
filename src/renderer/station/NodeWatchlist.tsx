import { useEffect, useState } from 'react';

import type { DesktopContact } from '../../shared/stationContacts';
import type { StationDesktopApi } from '../../shared/stationDesktop';
import type { NodeWatchlist as WatchlistPage } from '../../shared/stationNodes';
import { describeFailure } from './describeFailure';
import { nodeKind, nodeTime, openNodeChat } from './nodeDirectory';
import {
  formatNodeReading,
  nodeReadingLabel,
  nodeReadingSource,
  useNodeReadingUnits,
} from './nodeReadingsFormat';
import { StationAvatar } from './StationAvatar';
import { StationNodeInspector } from './StationNodeInspector';

type Favorite = WatchlistPage['nodes'][number];
interface Props {
  api: StationDesktopApi;
  profile: string;
  radio: string;
  connected: boolean;
  directoryRevision: string;
  nodeRevision: string;
  unreadRevision: string;
  onOpenConversation: (id: string) => void;
  onOpenRoom: (radio: string, peer: string) => void;
}

export function NodeWatchlist(props: Props) {
  const { api, profile, radio, connected, directoryRevision, nodeRevision } = props;
  const [page, setPage] = useState<WatchlistPage>();
  const [pages, setPages] = useState<string[]>([]);
  const [selection, setSelection] = useState<{ node: Favorite; series?: string }>();
  const [contact, setContact] = useState<DesktopContact>();
  const [version, setVersion] = useState(0);
  const [failure, setFailure] = useState('');
  const [settled, setSettled] = useState('');
  const [working, setWorking] = useState(false);
  const [key, setKey] = useState('');
  const [units] = useNodeReadingUnits(profile);
  const after = pages.at(-1),
    selectedKey = selection?.node.peer_key;
  const refresh = () => {
    setVersion((n) => n + 1);
  };
  const requestKey = JSON.stringify([
    after,
    directoryRevision,
    nodeRevision,
    props.unreadRevision,
    version,
  ]);
  const loading = requestKey !== settled;

  useEffect(() => {
    let live = true;
    void api
      .nodeWatchlist(profile, radio, after)
      .then(
        (result) => {
          if (live) {
            setPage(result);
            setFailure('');
          }
        },
        (error: unknown) => {
          if (live) setFailure(describeFailure(error));
        },
      )
      .finally(() => {
        if (live) setSettled(requestKey);
      });
    return () => {
      live = false;
    };
  }, [api, profile, radio, after, requestKey]);

  useEffect(() => {
    if (!selectedKey) return;
    let live = true;
    void api.contacts(profile, radio, { search: selectedKey }).then(
      (result) => {
        if (live) setContact(result.contacts.find((node) => node.public_key === selectedKey));
      },
      (error: unknown) => {
        if (live) setFailure(describeFailure(error));
      },
    );
    return () => {
      live = false;
    };
  }, [api, profile, radio, selectedKey, directoryRevision, version]);

  async function act(effect: () => Promise<void>) {
    setWorking(true);
    setFailure('');
    try {
      await effect();
    } catch (cause) {
      // catch-no-log-ok The watchlist displays the failed local action.
      setFailure(describeFailure(cause));
    } finally {
      setWorking(false);
    }
  }
  function favorite(peer: string, pinned: boolean) {
    return act(async () => {
      await api.command(profile, {
        kind: 'friend.set',
        command_id: crypto.randomUUID(),
        radio_id: radio,
        peer_key: peer,
        pinned,
      });
      if (pinned) {
        setKey('');
        setPages([]);
      }
      refresh();
    });
  }
  function inspect(node: Favorite, series?: string) {
    setContact(undefined);
    setSelection({ node, series });
  }
  const focus = selection?.node;
  const loadedContact = contact?.public_key === selectedKey ? contact : undefined;
  return (
    <section className="node-watchlist" aria-label="favorite nodes">
      <header className="node-watch-head">
        <div>
          <h2>watchlist</h2>
          <p>favorite nodes and their pinned readings</p>
        </div>
        <details className="node-watch-add">
          <summary>add favorite</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void favorite(key, true);
            }}
          >
            <label>
              contact public key
              <input
                required
                pattern="[a-f0-9]{64}"
                value={key}
                onChange={(e) => {
                  setKey(e.target.value);
                }}
              />
            </label>
            <button disabled={working}>save favorite</button>
          </form>
        </details>
      </header>
      {failure && (
        <p className="station-error" role="alert">
          {failure}
        </p>
      )}
      {!page && loading && <p role="status">loading favorites…</p>}
      {page?.nodes.length === 0 && (
        <p className="station-net-empty">
          {pages.length
            ? 'no more favorites on this page.'
            : 'no favorites saved for this radio. select a node in contacts to add it here.'}
        </p>
      )}
      <ul className="node-watch-grid" aria-busy={loading}>
        {page?.nodes.map((node) => (
          <li className="node-watch-card" key={node.peer_key}>
            <header>
              <StationAvatar identity={node.peer_key} />
              <button
                type="button"
                onClick={() => {
                  inspect(node);
                }}
              >
                <strong>{node.name || node.peer_key.slice(0, 12)}</strong>
                <span>
                  {nodeKind(node.type)} · {node.peer_key.slice(0, 8)}
                </span>
              </button>
            </header>
            <div className="node-watch-advert">
              last advert <time>{nodeTime(node.last_advert_seconds)}</time>
            </div>
            {node.pins.length ? (
              <ul className="node-watch-pins" aria-label="pinned readings">
                {node.pins.map((series) => (
                  <li key={series.series_id}>
                    <button
                      onClick={() => {
                        inspect(node, series.series_id);
                      }}
                    >
                      <span>
                        <b>{nodeReadingLabel(series)}</b>
                        <small>{nodeReadingSource(series)}</small>
                      </span>
                      <span className="node-watch-value">
                        <b>{formatNodeReading(series, units)}</b>
                        <time dateTime={new Date(series.observed_at).toISOString()}>
                          {nodeTime(series.observed_at / 1000)}
                        </time>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="node-watch-nopins">no pinned readings</p>
            )}
            <footer>
              {node.type === 3 ? (
                <button
                  onClick={() => {
                    props.onOpenRoom(radio, node.peer_key);
                  }}
                >
                  open room
                </button>
              ) : node.type === 1 || node.conversation_id ? (
                <button
                  disabled={working}
                  onClick={() =>
                    void act(async () => {
                      props.onOpenConversation(
                        await openNodeChat(
                          api,
                          profile,
                          radio,
                          node.peer_key,
                          node.conversation_id,
                        ),
                      );
                    })
                  }
                >
                  open chat{node.unread_count ? ' · ' + String(node.unread_count) : ''}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    inspect(node);
                  }}
                >
                  inspect node
                </button>
              )}
              <button disabled={working} onClick={() => void favorite(node.peer_key, false)}>
                remove
              </button>
            </footer>
          </li>
        ))}
      </ul>
      {(pages.length > 0 || page?.next) && (
        <nav className="station-net-paging" aria-label="favorite pages">
          <button
            disabled={!pages.length || loading}
            onClick={() => {
              setPages((old) => old.slice(0, -1));
            }}
          >
            previous
          </button>
          <span>page {pages.length + 1}</span>
          <button
            disabled={!page?.next || loading}
            onClick={() => {
              const next = page?.next;
              if (next) setPages((old) => [...old, next]);
            }}
          >
            next
          </button>
        </nav>
      )}
      {selection && focus && (
        <StationNodeInspector
          key={focus.peer_key}
          {...props}
          modal
          contact={loadedContact}
          peer={
            loadedContact ?? {
              public_key: focus.peer_key,
              name: focus.name,
              active: focus.active,
              type: focus.type,
              last_advert_seconds: focus.last_advert_seconds,
              favorite: true,
              conversation_id: focus.conversation_id,
            }
          }
          revision={nodeRevision}
          initialSeries={selection.series}
          close={() => {
            setSelection(undefined);
          }}
          onContactChange={(verified) => {
            if (verified) setContact(verified);
            refresh();
          }}
          onPinsChange={refresh}
          onFavoriteChange={(pinned) => {
            if (!pinned) setSelection(undefined);
            refresh();
          }}
          connected={connected}
        />
      )}
    </section>
  );
}
