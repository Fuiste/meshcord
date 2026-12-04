import { useState } from 'react';

import type { ExportSelection, InterchangeApi } from '../../shared/stationInterchange';
import { describeFailure } from './StationWorkspace';

export function ExportSelectionButton({
  api,
  profile,
  target,
}: {
  api: InterchangeApi;
  profile: string;
  target: ExportSelection;
}) {
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState('');
  const exportFile = async () => {
    setBusy(true);
    setStatus('');
    try {
      const file = await api.exportSelection(profile, target);
      if (file) setStatus('saved · ' + String(file.bytes) + ' bytes');
    } catch (cause) {
      // catch-no-log-ok the export result is shown beside the selected record.
      setStatus(describeFailure(cause));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <button disabled={busy} onClick={() => void exportFile()}>
        {target.kind === 'waypoint' ? 'export waypoint (.gpx)' : 'export incident report (.json)'}
      </button>
      {status && <p role="status">{status}</p>}
    </div>
  );
}
