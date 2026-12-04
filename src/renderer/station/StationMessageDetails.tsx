import { StationIcon } from './StationIcon';
import { type ChatRow } from './stationMessageWire';

export function StationMessageDetails({
  row,
  radio,
  channel,
  state,
  close,
}: {
  row: ChatRow;
  radio: string;
  channel: string;
  state: string;
  close: () => void;
}) {
  const attempt = row.latest_attempt;
  return (
    <aside className="station-message-details" aria-label="message inspector">
      <header>
        <h2>{row.direction === 'outbound' ? 'send details' : 'message details'}</h2>
        <button type="button" onClick={close} aria-label="close message details">
          <StationIcon name="close" />
        </button>
      </header>
      <section>
        <h3>
          {attempt
            ? 'attempt ' + String(attempt.attempt)
            : row.direction === 'inbound'
              ? 'received message'
              : 'sent message'}
        </h3>
        <p>{new Date(row.timestamp).toLocaleString()}</p>
      </section>
      {attempt && (
        <section>
          <strong>{state}</strong>
          {attempt.updated_at !== undefined && (
            <p>{new Date(attempt.updated_at).toLocaleTimeString()}</p>
          )}
          {attempt.state === 'quiet' && (
            <p>
              the listening window closed without a matching repeat. recipient delivery is unknown.
            </p>
          )}
          {attempt.state === 'heard' && <p>the radio heard a matching repeat on the mesh.</p>}
        </section>
      )}
      <dl>
        <dt>radio</dt>
        <dd>{radio}</dd>
        <dt>conversation</dt>
        <dd>{channel}</dd>
        <dt>sender</dt>
        <dd>{row.direction === 'outbound' ? radio : row.sender || 'unknown'}</dd>
        {row.channel_scope && (
          <>
            <dt>scope</dt>
            <dd>{row.channel_scope}</dd>
          </>
        )}
        {row.reception && (
          <>
            <dt>received via</dt>
            <dd>radio</dd>
          </>
        )}
        <dt>hops</dt>
        <dd>{row.reception?.hops ?? 'unavailable'}</dd>
        <dt>times heard</dt>
        <dd>{row.reception?.heard_count ?? 'unavailable'}</dd>
        <dt>rssi</dt>
        <dd>
          {row.reception?.rssi_dbm == null
            ? 'unavailable'
            : String(row.reception.rssi_dbm) + ' dBm'}
        </dd>
        <dt>snr</dt>
        <dd>
          {row.reception?.snr_db == null ? 'unavailable' : String(row.reception.snr_db) + ' dB'}
        </dd>
      </dl>
    </aside>
  );
}
