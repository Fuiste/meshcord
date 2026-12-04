import { useEffect, useRef, useState } from 'react';

import type {
  StationDesktopApi,
  StationDesktopSnapshot,
  StationSearchHit,
} from '../../shared/stationDesktop';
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
  const radios = new Map(snapshot.conversations.map((c) => [c.radio_id, c.radio_id.slice(0, 12)]));
  for (const d of snapshot.devices) if (d.radio_id) radios.set(d.radio_id, deviceName(d));
  for (const r of snapshot.radios) radios.set(r.radio_id, r.name);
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
    setLoading(true);
    setError('');
    try {
      const result = await api.search(profile, radio, query, before);
      if (ticket !== generation.current) return;
      setHits(result.messages);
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
        disabled={!radio}
        onClick={() => {
          setOpen(true);
        }}
        aria-keyshortcuts="Control+K Meta+K"
      >
        search messages
      </button>
      {open && (
        <dialog
          ref={dialog}
          className="station-appearance station-search"
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
          aria-labelledby="station-search-title"
        >
          <header>
            <h1 id="station-search-title">search messages</h1>
            <button onClick={close} aria-label="close search">
              ×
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
                  {new Date(m.timestamp).toLocaleString()}
                </small>
                <strong>{m.text}</strong>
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
        </dialog>
      )}
    </>
  );
}
import { deviceName } from './radioChoices';
