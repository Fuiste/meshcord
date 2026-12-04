import { useEffect, useState } from 'react';

import type { DesktopContact } from '../../shared/stationContacts';
import type { StationDesktopApi } from '../../shared/stationDesktop';
import { describeFailure, type RunCommand } from './StationWorkspace';

export function BoardEnroll({
  api,
  profile,
  radio,
  disabled,
  run,
  done,
}: {
  api: StationDesktopApi;
  profile: string;
  radio: string;
  disabled: boolean;
  run: RunCommand;
  done: (key: string) => void;
}) {
  const [search, setSearch] = useState(''),
    [contacts, setContacts] = useState<readonly DesktopContact[]>([]);
  const [key, setKey] = useState(''),
    [name, setName] = useState(''),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      void api
        .contacts(profile, radio, { search })
        .then((page) => {
          if (active) {
            setContacts(page.contacts.filter((row) => row.type === 1 && row.active));
            setError('');
          }
        })
        .catch((cause: unknown) => {
          if (active) setError(describeFailure(cause));
        });
    }, 120);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, profile, radio, search]);
  return (
    <form
      className="board-enroll"
      onSubmit={async (e) => {
        e.preventDefault();
        if (
          key &&
          name.trim() &&
          (await run({ kind: 'board.enroll', radio_id: radio, host_key: key, name: name.trim() }))
        )
          done(key);
      }}
    >
      <h2>enroll a board host</h2>
      <label>
        find a verified contact
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
          placeholder="contact name or public key"
        />
      </label>
      <label>
        board contact
        <select
          required
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setName(contacts.find((c) => c.public_key === e.target.value)?.name ?? '');
          }}
        >
          <option value="">choose a verified contact</option>
          {contacts.map((c) => (
            <option key={c.public_key} value={c.public_key}>
              {c.name} · {c.public_key.slice(0, 12)}
            </option>
          ))}
        </select>
      </label>
      <label>
        board name
        <input
          value={name}
          required
          maxLength={128}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
      </label>
      {!contacts.length && !error && <p>refresh contacts in network to discover board hosts.</p>}
      {error && <p role="alert">{error}</p>}
      <button className="station-primary" disabled={disabled || !key || !name.trim()}>
        save board host
      </button>
    </form>
  );
}
