import { useMemo, useState } from 'react';

import { createCc1BoardClient } from '../lib/cascadiaBoard';
import { resetBoardClientsAfterImport } from '../lib/cascadiaBoardTransport';
import {
  archivedWriteCount,
  associateBoardArchive,
  boardArchives,
} from '../lib/meshcordBoardArchive';
import { currentMeshcordRadioScope, isMeshcordRadioScope } from '../lib/meshcordRadioScope';
import { CascadiaBoardView } from './CascadiaBoardView';

/** Legacy source selection never receives a transport. Association copies only local records. */
export function BoardArchivePanel({
  slot,
  scope,
  radioLabel,
  online,
  onAssociated,
}: {
  slot: string;
  scope: string;
  radioLabel: string;
  online: boolean;
  onAssociated: () => void;
}) {
  const archives = useMemo(() => boardArchives(localStorage, scope), [scope]);
  const [source, setSource] = useState('');
  const [hostKey, setHostKey] = useState('');
  const [error, setError] = useState('');
  const archive = archives.find((candidate) => candidate.source === source) ?? archives[0];
  const host =
    archive?.hosts.find((candidate) => candidate.publicKey === hostKey) ?? archive?.hosts[0];
  const preview = useMemo(
    () =>
      archive && host?.adapterId === 'cc1'
        ? createCc1BoardClient({
            identityId: archive.source,
            host,
            sendDm: () => Promise.reject(new Error('read-only board archive')),
          })
        : undefined,
    [archive, host],
  );
  if (!archive || !host) return null;
  const current = currentMeshcordRadioScope(slot);
  const count = archivedWriteCount(localStorage, archive.source, host);
  return (
    <details className="border-ink-700 rounded border p-3 text-sm">
      <summary className="cursor-pointer">saved board archives</summary>
      <label className="mt-2 block">
        source profile{' '}
        <select
          value={archive.source}
          onChange={(e) => {
            setSource(e.target.value);
            setHostKey('');
            setError('');
          }}
        >
          {archives.map((item) => (
            <option key={item.source} value={item.source}>
              {item.source}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        archived board{' '}
        <select
          value={host.publicKey}
          onChange={(e) => {
            setHostKey(e.target.value);
          }}
        >
          {archive.hosts.map((item) => (
            <option key={item.publicKey} value={item.publicKey}>
              {item.name}
            </option>
          ))}
        </select>
      </label>
      {count !== undefined && count > 0 && (
        <p>
          {count} unconfirmed board {count === 1 ? 'write' : 'writes'}
        </p>
      )}
      {count === undefined && <p role="alert">the saved write journal is unreadable</p>}
      {online && current && !isMeshcordRadioScope(archive.source) && (
        <div className="my-2">
          <p>
            link this archive only if these posts were sent by {radioLabel} ({current.slice(12, 24)}
            ). pending requests will be available for manual retry.
          </p>
          <button
            type="button"
            className="rounded border px-2 py-1"
            onClick={() => {
              try {
                resetBoardClientsAfterImport(slot);
                associateBoardArchive(slot, archive.source);
                onAssociated();
              } catch (cause) {
                // catch-no-log-ok Display the association failure next to the archive control.
                setError(
                  cause instanceof Error ? cause.message : 'unable to associate this board history',
                );
              }
            }}
          >
            associate archive with this radio
          </button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {preview && (
        <CascadiaBoardView
          key={archive.source + host.publicKey}
          boardName={host.name}
          client={preview}
          online={false}
          radioLabel="saved archive"
          offlineReason="read-only board archive"
        />
      )}
    </details>
  );
}
