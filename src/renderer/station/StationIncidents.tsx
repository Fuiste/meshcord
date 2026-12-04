import './incidents.css';

import { useEffect, useState } from 'react';

import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import type { IncidentPage, IncidentTimeline } from '../../shared/stationIncidents';
import { ExportSelectionButton } from './ExportSelectionButton';
import { radioChoices } from './radioChoices';
import { describeFailure, type RunCommand } from './StationWorkspace';

interface Props {
  api: StationDesktopApi;
  profile: string;
  snapshot: StationDesktopSnapshot;
  run: RunCommand;
  disabled: boolean;
  openChat: (id: string) => void;
}
const severity = ['mayday', 'urgent', 'safety', 'routine'];
const readable = (s: string) => s.replaceAll('_', ' ');
export function StationIncidents({ api, profile, snapshot, run, disabled, openChat }: Props) {
  const choices = radioChoices(snapshot);
  const [choice, setChoice] = useState(''),
    radio = choices.has(choice) ? choice : (choices.keys().next().value ?? '');
  const [closed, setClosed] = useState(false),
    [trail, setTrail] = useState<number[]>([]),
    [selected, setSelected] = useState('');
  const [history, setHistory] = useState<number[]>([]),
    [note, setNote] = useState(''),
    [confirm, setConfirm] = useState(false);
  const [page, setPage] = useState<typeof IncidentPage.Type | null>(null),
    [detail, setDetail] = useState<typeof IncidentTimeline.Type | null>(null);
  const [failure, setFailure] = useState(''),
    [detailError, setDetailError] = useState('');
  const before = trail.at(-1),
    older = history.at(-1);
  const selectedId = page?.incidents.some((r) => r.incident_id === selected)
    ? selected
    : page?.incidents[0]?.incident_id;
  const row = detail?.incident;
  useEffect(() => {
    let current = true;
    if (radio)
      void api.incidents(profile, radio, closed, before).then(
        (result) => {
          if (current) {
            setPage(result);
            setFailure('');
          }
        },
        (error: unknown) => {
          if (current) setFailure(describeFailure(error));
        },
      );
    return () => {
      current = false;
    };
  }, [api, profile, radio, closed, before, snapshot.incident_revision]);
  useEffect(() => {
    let current = true;
    if (radio && selectedId)
      void api.incident(profile, radio, selectedId, older).then(
        (result) => {
          if (current) {
            setDetail(result);
            setDetailError('');
          }
        },
        (error: unknown) => {
          if (current) setDetailError(describeFailure(error));
        },
      );
    return () => {
      current = false;
    };
  }, [api, profile, radio, selectedId, older, snapshot.incident_revision]);
  function clearDetail() {
    setDetail(null);
    setSelected('');
    setHistory([]);
    setNote('');
    setConfirm(false);
    setDetailError('');
  }
  function reset() {
    setTrail([]);
    setPage(null);
    clearDetail();
  }
  const current = row?.radio_id === radio && row.incident_id === selectedId ? row : null;
  return (
    <main className="station-incidents">
      <header>
        <h1>incidents</h1>
        {choices.size > 0 && (
          <label>
            receiver{' '}
            <select
              value={radio}
              onChange={(e) => {
                reset();
                setChoice(e.target.value);
              }}
            >
              {Array.from(choices, ([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      <nav aria-label="incident status">
        {['open', 'resolved'].map((label, i) => (
          <button
            key={label}
            aria-pressed={closed === Boolean(i)}
            onClick={() => {
              reset();
              setClosed(Boolean(i));
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {failure && <p role="alert">{failure}</p>}
      {!radio ? (
        <p>connect a companion to collect reports.</p>
      ) : page?.incidents.length === 0 ? (
        <p>no {closed ? 'resolved' : 'open'} reports for this receiver.</p>
      ) : null}
      <div className="incident-grid">
        <div className="incident-list">
          {page?.incidents.map((r) => (
            <button
              key={r.incident_id}
              aria-pressed={selectedId === r.incident_id}
              onClick={() => {
                if (selectedId === r.incident_id) return;
                clearDetail();
                setSelected(r.incident_id);
              }}
            >
              <strong>
                {r.drill ? 'drill · ' : ''}
                {severity[r.severity]}
              </strong>
              <span>{r.sender}</span>
              <small>
                {r.codes.join(' ')}
                {r.reference ? ' · #' + r.reference : ''}
              </small>
            </button>
          ))}
          {trail.length > 0 && (
            <button
              onClick={() => {
                clearDetail();
                setTrail(trail.slice(0, -1));
              }}
            >
              newer incidents
            </button>
          )}
          {page?.next != null && (
            <button
              onClick={() => {
                clearDetail();
                setTrail([...trail, page.next!]);
              }}
            >
              older incidents
            </button>
          )}
        </div>
        {current && (
          <section aria-label="incident detail">
            <header>
              <h2>
                {severity[current.severity]}
                {current.reference ? ' · #' + current.reference : ''}
              </h2>
              <button
                onClick={() => {
                  openChat(current.conversation_id);
                }}
              >
                open conversation
              </button>
            </header>
            <p>{current.detail || current.codes.join(' ')}</p>
            <ExportSelectionButton
              key={current.incident_id}
              api={api}
              profile={profile}
              target={{ kind: 'incident', radio, id: current.incident_id }}
            />
            <dl>
              <div>
                <dt>reporter</dt>
                <dd>{current.own ? 'this station' : current.sender}</dd>
              </div>
              <div>
                <dt>first seen</dt>
                <dd>{new Date(current.first_seen).toLocaleString()}</dd>
              </div>
              <div>
                <dt>acknowledgements heard</dt>
                <dd>{current.heard_acks}</dd>
              </div>
              {current.latitude !== null && current.longitude !== null && (
                <div>
                  <dt>reported position</dt>
                  <dd>
                    {current.latitude}, {current.longitude}
                  </dd>
                </div>
              )}
            </dl>
            <div className="incident-actions">
              {!current.own && current.status === 'open' && (
                <button
                  disabled={disabled}
                  onClick={() =>
                    void run({
                      kind: 'incident.respond',
                      radio_id: radio,
                      incident_id: current.incident_id,
                      response: 'ack',
                    })
                  }
                >
                  {current.beacon ? 'confirm beacon' : 'acknowledge report'}
                </button>
              )}
              {current.own && current.beacon && current.status === 'open' && (
                <button
                  disabled={disabled}
                  onClick={() => {
                    if (!confirm) setConfirm(true);
                    else {
                      setConfirm(false);
                      void run({
                        kind: 'incident.respond',
                        radio_id: radio,
                        incident_id: current.incident_id,
                        response: 'cancel',
                      });
                    }
                  }}
                >
                  {confirm ? 'confirm sending “i am ok”' : 'cancel my beacon'}
                </button>
              )}
              <button
                disabled={disabled}
                onClick={() =>
                  void run({
                    kind: 'incident.state',
                    radio_id: radio,
                    incident_id: current.incident_id,
                    status: closed ? 'open' : 'resolved',
                    expected_revision: current.revision,
                  })
                }
              >
                {closed ? 'reopen' : 'resolve locally'}
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (
                  await run({
                    kind: 'incident.note',
                    radio_id: radio,
                    incident_id: current.incident_id,
                    text: note,
                  })
                )
                  setNote('');
              }}
            >
              <label>
                station note{' '}
                <input
                  value={note}
                  maxLength={1000}
                  onChange={(e) => {
                    setNote(e.target.value);
                  }}
                />
              </label>
              <button disabled={disabled || !note.trim()}>save note</button>
            </form>
            <h3>activity</h3>
            <ol>
              {detail?.events.map((e) => (
                <li key={e.seq}>
                  <time>{new Date(e.at).toLocaleString()}</time>
                  <strong>{readable(e.kind)}</strong>
                  {e.detail && <span>{e.detail}</span>}
                </li>
              ))}
            </ol>
            {history.length > 0 && (
              <button
                onClick={() => {
                  setHistory(history.slice(0, -1));
                }}
              >
                newer activity
              </button>
            )}
            {detail?.next != null && (
              <button
                onClick={() => {
                  setHistory([...history, detail.next!]);
                }}
              >
                older activity
              </button>
            )}
          </section>
        )}
      </div>
      {detailError && <p role="alert">{detailError}</p>}
    </main>
  );
}
