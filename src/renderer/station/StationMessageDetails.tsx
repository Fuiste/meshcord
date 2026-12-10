import type { StationDesktopApi } from '../../shared/stationDesktop';
import { HeardRepeaterList } from './HeardRepeaterList';
import { StationIcon } from './StationIcon';
import { type ChatRow, isAnalyzerOnly } from './stationMessageWire';

export function StationMessageDetails({
  row,
  api,
  profile,
  channelSend,
  radio,
  channel,
  state,
  close,
}: {
  row: ChatRow;
  api: StationDesktopApi;
  profile: string;
  channelSend: boolean;
  radio: string;
  channel: string;
  state: string;
  close: () => void;
}) {
  const attempt = row.latest_attempt;
  const shadow = isAnalyzerOnly(row);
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
            : shadow
              ? 'analyzer only'
              : row.direction === 'inbound'
                ? 'received message'
                : 'sent message'}
        </h3>
        <dl>
          {!shadow && row.observed_at !== undefined && (
            <>
              <dt>recorded locally</dt>
              <dd>
                {row.observed_at === null ? 'unknown' : new Date(row.observed_at).toLocaleString()}
              </dd>
            </>
          )}
          <dt>sender time</dt>
          <dd>{new Date(row.timestamp).toLocaleString()}</dd>
        </dl>
      </section>
      {row.observation && (
        <section className="station-observation-evidence" aria-label="message observations">
          <h3>observations</h3>
          <ul>
            <li>
              <StationIcon name="radio" />
              <div>
                <strong>{radio}</strong>
                <small>
                  {row.direction === 'outbound'
                    ? 'transmitting radio'
                    : shadow
                      ? 'no local receipt'
                      : 'heard locally'}
                </small>
              </div>
            </li>
            {row.observation.sources.map((source) => (
              <li key={source.source_id}>
                <StationIcon name="observations" />
                <div>
                  <strong>{source.name}</strong>
                  <small>
                    analyzer ·{' '}
                    <time dateTime={new Date(source.observed_at).toISOString()}>
                      {new Date(source.observed_at).toLocaleString()}
                    </time>
                  </small>
                  {source.observers.length > 0 && (
                    <small>observers · {source.observers.join(', ')}</small>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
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
      {channelSend && (
        <HeardRepeaterList
          key={row.message_id}
          api={api}
          profile={profile}
          message={row.message_id}
          count={row.reception?.heard_count}
          attempt={attempt}
        />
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
        {row.reception && !shadow && (
          <>
            <dt>received via</dt>
            <dd>radio</dd>
          </>
        )}
        {!shadow && (
          <>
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
          </>
        )}
      </dl>
    </aside>
  );
}
