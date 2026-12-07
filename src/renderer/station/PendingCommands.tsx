import { useEffect, useState } from 'react';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import type { PendingCommand } from '../../shared/stationIntent';
import { describeFailure } from './describeFailure';

function outcome({ receipt }: PendingCommand) {
  if (!receipt) return 'receipt unavailable';
  if (receipt.status === 'missing') return 'no station receipt yet';
  if (receipt.status === 'failed') return 'station reported ' + (receipt.code ?? 'failure');
  return (
    receipt.evidence?.replaceAll('_', ' ') ??
    (receipt.status === 'complete' ? 'station accepted' : 'station processing')
  );
}

export function PendingCommands({
  api,
  profile,
  epoch,
  online,
}: {
  api: StationDesktopApi;
  profile: string;
  epoch: number;
  online: boolean;
}) {
  const [rows, setRows] = useState<readonly PendingCommand[]>([]);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    if (online)
      void api.pendingCommands(profile).then(
        (next) => {
          if (current) {
            setRows(next);
            setError('');
          }
        },
        (cause: unknown) => {
          if (current) setError(describeFailure(cause));
        },
      );
    return () => {
      current = false;
    };
  }, [api, profile, epoch, online, refresh]);
  return (
    <>
      {error && (
        <p role="alert" className="station-error">
          {error}
        </p>
      )}
      {rows.map((row) => (
        <div key={row.intent.command_id} className="station-banner" role="status">
          <span>
            {row.intent.kind} · {outcome(row)} <code>{row.intent.command_id}</code>. dismiss to
            allow a new attempt.
          </span>{' '}
          <button
            disabled={!online}
            onClick={() => {
              setRefresh((n) => n + 1);
            }}
          >
            check receipt
          </button>{' '}
          <button
            onClick={() => {
              void api.dismissCommand(profile, row.intent.command_id).then(
                () => {
                  setRows((prior) =>
                    prior.filter((item) => item.intent.command_id !== row.intent.command_id),
                  );
                },
                (cause: unknown) => {
                  setError(describeFailure(cause));
                },
              );
            }}
          >
            dismiss
          </button>
        </div>
      ))}
    </>
  );
}
