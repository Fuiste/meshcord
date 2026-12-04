import { useState } from 'react';

import { inspectCompanionImage, type InspectedCompanionImage } from '../../shared/stationFirmware';
import { maxFirmwareFileBytes } from '../../shared/stationUf2';

export function StationFirmwareImage({ model }: { model: string | null }) {
  const [result, setResult] = useState<InspectedCompanionImage>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function inspect(file: File | undefined) {
    setResult(undefined);
    setError('');
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > maxFirmwareFileBytes)
        throw new Error('firmware exceeds the inspection limit');
      setResult(inspectCompanionImage(file.name, new Uint8Array(await file.arrayBuffer()), model));
    } catch (cause) {
      // catch-no-log-ok the local file inspection error is shown inline.
      setError(cause instanceof Error ? cause.message : 'could not read firmware');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details>
      <summary>inspect firmware image</summary>
      <p>
        check a heltec v3, v4 oled/tft or rak4631 companion v1.19.0 release file against this radio.
      </p>
      <label>
        companion firmware file
        <input
          type="file"
          accept=".uf2,.bin"
          disabled={busy}
          onChange={(event) => {
            void inspect(event.currentTarget.files?.[0]);
          }}
        />
      </label>
      {busy && <p role="status">checking release digest…</p>}
      {error && <p role="alert">{error}</p>}
      {result && (
        <p role="status">
          verified {result.board} · {result.transport} · v{result.release}
          <br />
          <code>{result.sha256}</code>
        </p>
      )}
    </details>
  );
}
