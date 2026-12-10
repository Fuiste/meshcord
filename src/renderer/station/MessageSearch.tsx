import './messageSearch.css';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import type {
  StationDesktopApi,
  StationDesktopSnapshot,
  StationSearchHit,
} from '../../shared/stationDesktop';
import { messagePreviewText } from './messageAttention';
import { radioChoices } from './radioChoices';
import { StationIcon } from './StationIcon';
import { describeFailure } from './StationWorkspace';

export function MessageSearch({
  api,
  profile,
  snapshot,
  selectedRadio,
  choose,
}: {
  api: StationDesktopApi;
  profile: string;
  snapshot: StationDesktopSnapshot;
  selectedRadio?: string;
  choose: (hit: StationSearchHit) => void;
}) {
  const radios = radioChoices(snapshot);
  const [chosenRadio, setRadio] = useState('');
  const radio = [chosenRadio, selectedRadio, ...radios.keys()].find((id) => id && radios.has(id));
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState(''),
    [next, setNext] = useState<string | null>(null);
  const [hits, setHits] = useState<readonly StationSearchHit[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false),
    [searched, setSearched] = useState(false);
  const generation = useRef(0);
  const rows = snapshot.conversations.filter((row) => row.radio_id === radio);
  const revision = rows.some((row) => row.last_sequence === undefined)
    ? snapshot.cursor
    : String(Math.max(0, ...rows.map((row) => row.last_sequence ?? 0)));
  const observed = useRef('');
  const refresh = useEffectEvent(async () => {
    if (!radio || observed.current === revision) return;
    const ticket = generation.current;
    observed.current = revision;
    try {
      const result = await api.search(profile, radio, query);
      if (ticket !== generation.current) return;
      const boundary = result.messages.at(-1)?.message_id;
      const overlap = boundary ? hits.findIndex((hit) => hit.message_id === boundary) : -1;
      if (overlap < 0 || !result.next) {
        setHits(result.messages);
        setNext(result.next);
      } else {
        setHits([...result.messages, ...hits.slice(overlap + 1)]);
      }
    } catch (cause) {
      if (ticket === generation.current) setError(describeFailure(cause));
    }
  });
  useEffect(() => {
    if (!open || !searched || loading || observed.current === revision) return;
    const timer = setTimeout(() => void refresh(), 200);
    return () => {
      clearTimeout(timer);
    };
  }, [open, searched, loading, revision]);
  const invalidate = () => {
    generation.current++;
    setHits([]);
    setNext(null);
    setError('');
    setLoading(false);
    setSearched(false);
  };
  const close = () => {
    dialog.current?.close();
    setOpen(false);
    invalidate();
    opener.current?.focus();
  };
  useEffect(() => {
    if (open && !dialog.current?.open) {
      dialog.current?.showModal();
      input.current?.focus();
    }
  }, [open]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        e.key.toLowerCase() === 'k' &&
        radio &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
    };
  }, [radio]);
  async function find(before?: string) {
    if (!radio || !query.trim()) return;
    const ticket = ++generation.current;
    if (!before) observed.current = revision;
    setLoading(true);
    setError('');
    try {
      const result = await api.search(profile, radio, query, before);
      if (ticket !== generation.current) return;
      setHits((previous) => (before ? [...previous, ...result.messages] : result.messages));
      setNext(result.next);
      setSearched(true);
    } catch (cause) {
      // catch-no-log-ok display station-side search failures in the dialog
      if (ticket === generation.current) setError(describeFailure(cause));
    } finally {
      if (ticket === generation.current) setLoading(false);
    }
  }
  return (
    <>
      <button
        ref={opener}
        className="station-icon-button"
        aria-label="search messages"
        title="search messages (ctrl+k)"
        disabled={!radio}
        onClick={() => {
          setOpen(true);
        }}
        aria-keyshortcuts="Control+K Meta+K"
      >
        <StationIcon name="search" />
      </button>
      {open &&
        createPortal(
          <dialog
            ref={dialog}
            className="station-search"
            onCancel={(e) => {
              e.preventDefault();
              close();
            }}
            aria-labelledby="station-search-title"
          >
            <header>
              <h1 id="station-search-title">search messages</h1>
              <button className="station-icon-button" onClick={close} aria-label="close search">
                <StationIcon name="close" />
              </button>
            </header>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void find();
              }}
            >
              <label>
                radio
                <select
                  value={radio ?? ''}
                  onChange={(e) => {
                    setRadio(e.target.value);
                    invalidate();
                  }}
                >
                  {[...radios].map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                search phrase
                <input
                  type="search"
                  ref={input}
                  maxLength={128}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    invalidate();
                  }}
                  placeholder="words from a message or sender"
                  required
                />
              </label>
              <button className="station-primary" disabled={loading || !query.trim()}>
                search
              </button>
            </form>
            {error && (
              <p className="station-error" role="alert">
                {error}
              </p>
            )}
            {loading && <p role="status">searching…</p>}
            {searched && !hits.length && <p role="status">no matching messages</p>}
            <div className="station-results">
              {hits.map((m) => (
                <button
                  key={m.message_id}
                  onClick={() => {
                    close();
                    choose(m);
                  }}
                >
                  <small>
                    {m.conversation_name} ·{' '}
                    {m.direction === 'outbound' ? 'you' : m.sender || 'unknown sender'} ·{' '}
                    {m.observed_at === null && 'sent '}
                    {new Date(m.observed_at ?? m.timestamp).toLocaleString()}
                  </small>
                  <strong>{messagePreviewText(m.text)}</strong>
                </button>
              ))}
            </div>
            {next && (
              <button
                disabled={loading}
                onClick={() => {
                  void find(next);
                }}
              >
                older matches
              </button>
            )}
          </dialog>,
          document.body,
        )}
    </>
  );
}
