import './profile.css';

import { useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import type {
  ProfileExport,
  ProfileImportResult,
  ProfilePreview,
} from '../../shared/stationMigration';
import type { ArchiveIndex } from '../../shared/stationProfileDesktop';
import { NotificationPreferences } from './NotificationPreferences';
import { describeFailure } from './StationWorkspace';

const kinds = {
  messages: 'messages',
  contacts: 'contacts',
  drafts: 'drafts',
  read_marks: 'read marks',
  board_hosts: 'board hosts',
  board_cache: 'board cache',
  board_requests: 'board requests',
  outbox: 'outbox',
  media_refs: 'media references',
  radio_evidence: 'radio evidence',
  radio_attempts: 'radio attempts',
  radio_floods: 'radio floods',
  conflicts: 'conflicts',
  preferences: 'preferences',
} satisfies Record<string, string>;
const kindName = (key: string) =>
  Object.hasOwn(kinds, key) ? kinds[key as keyof typeof kinds] : key.replaceAll('_', ' ');

function formatRecord(preview: string) {
  try {
    return JSON.stringify(JSON.parse(preview), null, 2);
  } catch {
    // catch-no-log-ok the original text remains readable for legacy archive formats.
    return preview;
  }
}

export function ProfileTransfer({ api, profile }: { api: StationDesktopApi; profile: string }) {
  const [preview, setPreview] = useState<ProfilePreview | null>(null),
    [receipt, setReceipt] = useState<ProfileImportResult | null>(null);
  const [exported, setExported] = useState<ProfileExport | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [id, setId] = useState('');
  const [kind, setKind] = useState('messages'),
    [archive, setArchive] = useState<ArchiveIndex | null>(null);
  const perform = async (task: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await task();
    } catch (cause) {
      // catch-no-log-ok the transfer page displays the failure without logging the donor's path or data
      setError(describeFailure(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="station-profile">
      <header>
        <p>local profile · this computer</p>
        <h1>{profile}</h1>
      </header>
      {error && (
        <p role="alert" className="station-error">
          {error}
        </p>
      )}
      <section>
        <h2>import an existing profile</h2>
        <p>
          to bring in history from mesh client cascadia or meshcord 1.x, close that app and choose
          the profile folder containing <code>mesh-client.db</code>. preview its messages and
          contacts before importing.
        </p>
        <button
          disabled={busy}
          onClick={() => {
            void perform(async () => {
              const next = await api.chooseImport(profile);
              if (!next) return;
              setPreview(next);
              setReceipt(null);
              setId(crypto.randomUUID());
            });
          }}
        >
          {busy ? 'working…' : 'choose source folder'}
        </button>
        {preview && (
          <div className="profile-preview">
            <h3>import preview</h3>
            <p>target profile · {profile}</p>
            <dl>
              {Object.entries(preview.counts).map(([key, count]) => (
                <div key={key}>
                  <dt>{kindName(key)}</dt>
                  <dd>{count.toLocaleString()}</dd>
                </div>
              ))}
            </dl>
            {preview.scopes.map((scope, index) => (
              <details key={index}>
                <summary>
                  {scope.radio_id ? 'radio ' + scope.radio_id.slice(0, 12) : 'unresolved identity'}
                </summary>
                {scope.radio_id && <code>{scope.radio_id}</code>}
                <p>
                  {Object.entries(scope.counts)
                    .map(([key, count]) => String(count) + ' ' + kindName(key))
                    .join(' · ')}
                </p>
              </details>
            ))}
            {preview.warnings.length > 0 && (
              <ul>
                {preview.warnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
            )}
            <p>
              attributed messages appear in history. unverified channels stay read-only. source
              records remain available in the archive.
            </p>
            <details>
              <summary>capture details</summary>
              <p>source {preview.source_id}</p>
              <p>
                sha-256 <code>{preview.digest}</code>
              </p>
            </details>
            <div className="board-actions">
              <button
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                }}
              >
                cancel preview
              </button>
              <button
                className="station-primary"
                disabled={busy}
                onClick={() => {
                  void perform(async () => {
                    const result = await api.applyImport(
                      profile,
                      id,
                      preview.capture_id,
                      preview.digest,
                    );
                    setReceipt(result);
                    setPreview(null);
                    setArchive(null);
                  });
                }}
              >
                import into {profile}
              </button>
            </div>
          </div>
        )}
        {receipt && (
          <p role="status">
            {receipt.added} added · {receipt.unchanged} unchanged · {receipt.conflicts} conflicts
          </p>
        )}
      </section>
      <section>
        <h2>source archive</h2>
        <p>inspect preserved records, including entries with an unresolved radio identity.</p>
        <div className="board-actions">
          <label>
            record type
            <select
              value={kind}
              onChange={(e) => {
                setKind(e.target.value);
                setArchive(null);
              }}
              disabled={busy}
            >
              {Object.entries(kinds).map(([id, name]) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <button
            disabled={busy}
            onClick={() => {
              void perform(async () => {
                setArchive(await api.archive(profile, kind));
              });
            }}
          >
            browse records
          </button>
        </div>
        {archive && (
          <div className="profile-archive">
            {archive.rows.length === 0 && <p>no preserved records of this type</p>}
            {archive.rows.map((row) => {
              const truncated = new TextEncoder().encode(row.preview).byteLength < row.bytes;
              return (
                <details key={row.seq}>
                  <summary>
                    {kindName(row.kind)} · {row.source_key} ·{' '}
                    {row.radio_id?.slice(0, 12) ?? 'unresolved'}
                  </summary>
                  <pre>{truncated ? row.preview + '…' : formatRecord(row.preview)}</pre>
                  {truncated && (
                    <button
                      disabled={busy}
                      onClick={() => {
                        void perform(() =>
                          api.saveArchiveRecord(
                            profile,
                            kind === 'conflicts' ? 'conflicts' : 'records',
                            row.seq,
                          ),
                        );
                      }}
                    >
                      save full record · {row.bytes.toLocaleString()} bytes
                    </button>
                  )}
                </details>
              );
            })}
            {archive.next !== null && (
              <button
                disabled={busy}
                onClick={() => {
                  void perform(async () => {
                    setArchive(await api.archive(profile, kind, archive.next ?? undefined));
                  });
                }}
              >
                next archive page
              </button>
            )}
          </div>
        )}
      </section>
      <section>
        <h2>export station data</h2>
        <p>save a private copy of this station to a new file.</p>
        <button
          disabled={busy}
          onClick={() => {
            void perform(async () => {
              const report = await api.exportProfile(profile);
              if (report) setExported(report);
            });
          }}
        >
          export profile
        </button>
        {exported && (
          <p role="status">
            {exported.bytes.toLocaleString()} bytes · sha-256 <code>{exported.sha256}</code>
          </p>
        )}
      </section>
      <NotificationPreferences api={api} profile={profile} />
    </main>
  );
}
