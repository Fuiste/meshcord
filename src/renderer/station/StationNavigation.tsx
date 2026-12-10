import './navigation.css';

import { useEffect, useRef, useState } from 'react';

import { StationIcon, type StationMark } from './StationIcon';

const marks: Partial<Record<Destination, StationMark>> = {
  chat: 'chat',
  network: 'network',
  map: 'map',
  rooms: 'rooms',
  boards: 'boards',
  spectrum: 'spectrum',
  analyzers: 'observations',
};

const destinations = [
  'chat',
  'network',
  'map',
  'rooms',
  'boards',
  'broadcasts',
  'spectrum',
  'monitor',
  'incidents',
  'radios',
  'analyzers',
  'profile',
] as const;
export type Destination = (typeof destinations)[number];
export type DirectoryTab = 'contacts' | 'friends' | 'cards' | 'roster';
export type MonitorTab = 'packets' | 'paths' | 'station' | 'activity';
export interface ToolTarget {
  page: Destination;
  label: string;
  terms: string;
  directory?: DirectoryTab;
  monitor?: MonitorTab;
}
const tools: readonly ToolTarget[] = [
  {
    page: 'analyzers',
    label: 'observation sources',
    terms: 'analyzer shadow messages corescope channel settings',
  },
  { page: 'chat', label: 'chat', terms: 'messages channels dms media composer retry' },
  { page: 'network', label: 'network', terms: 'contacts directory nodes', directory: 'contacts' },
  { page: 'map', label: 'map', terms: 'positions coordinates offline' },
  { page: 'rooms', label: 'rooms', terms: 'room servers join login membership' },
  { page: 'boards', label: 'boards', terms: 'threads discussion bulletin hosts' },
  { page: 'broadcasts', label: 'broadcasts', terms: 'schedules messages timer recurring' },
  {
    page: 'spectrum',
    label: 'spectrum',
    terms: 'receiver activity noise signal floor snr rssi stats',
  },
  {
    page: 'monitor',
    label: 'packet inspector',
    terms: 'monitor sniffer received bytes',
    monitor: 'packets',
  },
  {
    page: 'monitor',
    label: 'observed paths',
    terms: 'graph neighboring packet hashes',
    monitor: 'paths',
  },
  {
    page: 'monitor',
    label: 'station diagnostics',
    terms: 'database uptime process counters',
    monitor: 'station',
  },
  {
    page: 'monitor',
    label: 'activity log',
    terms: 'recent events changes history',
    monitor: 'activity',
  },
  { page: 'network', label: 'friends', terms: 'saved contacts', directory: 'friends' },
  { page: 'network', label: 'contact cards', terms: 'team contacts', directory: 'cards' },
  { page: 'network', label: 'team roster', terms: 'people teams operators', directory: 'roster' },
  {
    page: 'radios',
    label: 'radios',
    terms: 'connect disconnect recovery device channels firmware settings usb bluetooth',
  },
  {
    page: 'profile',
    label: 'profile',
    terms: 'import export archive migration desktop notifications',
  },
  { page: 'incidents', label: 'incidents', terms: 'projects coordination records' },
];
const core = (page: Destination) => page === 'chat' || page === 'network' || page === 'map';
function defaultPins(profile: string): Destination[] {
  const value = localStorage.getItem('meshcord.station.pins.' + profile);
  if (value === null) return ['rooms', 'boards', 'spectrum'];
  return destinations.filter((page) => !core(page) && value.split(',').includes(page));
}

export function StationNavigation({
  profile,
  page,
  open,
}: {
  profile: string;
  page: Destination;
  open: (target: ToolTarget) => void;
}) {
  const [pins, setPins] = useState(() => defaultPins(profile));
  const [opened, setOpened] = useState(false);
  const [query, setQuery] = useState('');
  const dialog = useRef<HTMLDialogElement>(null),
    opener = useRef<HTMLButtonElement>(null),
    input = useRef<HTMLInputElement>(null);
  const visible = tools.filter((tool) =>
    (tool.label + ' ' + tool.terms).includes(query.trim().toLowerCase()),
  );
  const show = () => {
    setOpened(true);
    setQuery('');
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === 'k' &&
        !document.querySelector('dialog[open]')
      ) {
        e.preventDefault();
        show();
      }
    };
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('keydown', key);
    };
  }, []);
  useEffect(() => {
    if (opened) {
      dialog.current?.showModal();
      input.current?.focus();
    }
  }, [opened]);
  const close = () => {
    dialog.current?.close();
    setOpened(false);
    opener.current?.focus();
  };
  const go = (target: ToolTarget) => {
    close();
    open(target);
  };
  const destinationButton = (target: Destination) => (
    <button
      key={target}
      aria-label={target}
      title={target}
      data-secondary={!core(target) || undefined}
      aria-current={page === target ? 'page' : undefined}
      onClick={() => {
        open({ page: target, label: target, terms: '' });
      }}
    >
      <StationIcon name={marks[target] ?? 'tools'} />
      <span>{target}</span>
    </button>
  );
  return (
    <nav aria-label="station views">
      {destinations.filter(core).map(destinationButton)}
      <button
        ref={opener}
        aria-label="all tools"
        title="all tools (ctrl+shift+k)"
        type="button"
        onClick={show}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+Shift+K Meta+Shift+K"
      >
        <StationIcon name="tools" />
        <span>all tools</span>
      </button>
      {destinations
        .filter((target) => !core(target) && (pins.includes(target) || page === target))
        .map(destinationButton)}
      {opened && (
        <dialog
          ref={dialog}
          className="station-tools"
          aria-labelledby="tool-title"
          onCancel={(e) => {
            e.preventDefault();
            close();
          }}
        >
          <header>
            <h2 id="tool-title">all tools</h2>
            <button type="button" onClick={close}>
              close
            </button>
          </header>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (visible.length) go(visible[0]);
            }}
          >
            <label htmlFor="tool-search">find a station tool</label>
            <input
              id="tool-search"
              type="search"
              ref={input}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
              }}
            />
          </form>
          <ul>
            {visible.map((t) => (
              <li key={t.label}>
                <button
                  onClick={() => {
                    go(t);
                  }}
                >
                  {t.label}
                </button>
              </li>
            ))}
          </ul>
          {!visible.length && <p>no matching tools</p>}
          <details>
            <summary>toolbar shortcuts</summary>
            <fieldset>
              <legend>pin to toolbar</legend>
              {destinations
                .filter((p) => !core(p))
                .map((p) => (
                  <label key={p}>
                    <input
                      type="checkbox"
                      checked={pins.includes(p)}
                      onChange={(e) => {
                        const next = e.target.checked
                          ? [...pins, p]
                          : pins.filter((item) => item !== p);
                        setPins(next);
                        localStorage.setItem('meshcord.station.pins.' + profile, next.join(','));
                      }}
                    />
                    {p}
                  </label>
                ))}
            </fieldset>
          </details>
        </dialog>
      )}
    </nav>
  );
}
