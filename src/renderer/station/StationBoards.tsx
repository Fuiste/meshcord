import './boards.css';

import { useEffect, useState } from 'react';

import type {
  BoardActivity,
  BoardCachedPage,
  BoardHosts,
  BoardSection,
} from '../../shared/stationBoardDesktop';
import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import { BoardEditor } from './BoardEditor';
import { BoardEnroll } from './BoardEnroll';
import { describeFailure, type RunCommand } from './StationWorkspace';

type Page = typeof BoardCachedPage.Type;
type Requests = typeof BoardActivity.Type.requests;
type Host = (typeof BoardHosts.Type.hosts)[number];
interface BoardContext {
  api: StationDesktopApi;
  profile: string;
  radio: string;
  cursor: string;
  run: RunCommand;
  disabled: boolean;
  live: boolean;
}
const receiptState = {
  accepted: 'queued',
  awaiting_receipt: 'awaiting host receipt',
  received: 'page received',
  saved: 'saved by host',
  unconfirmed: 'unconfirmed',
  failed: 'request failed',
};
const when = (at: number) => new Date(at).toLocaleString();

export function StationBoards({
  api,
  profile,
  snapshot,
  radioId,
  run,
  disabled,
}: {
  api: StationDesktopApi;
  profile: string;
  snapshot: StationDesktopSnapshot;
  radioId?: string;
  run: RunCommand;
  disabled: boolean;
}) {
  const choices = new Map(snapshot.conversations.map((c) => [c.radio_id, c.radio_id.slice(0, 12)]));
  for (const d of snapshot.devices) if (d.radio_id) choices.set(d.radio_id, deviceName(d));
  for (const r of snapshot.radios) choices.set(r.radio_id, r.name);
  const [choice, setChoice] = useState('');
  const radio = [choice, radioId, ...choices.keys()].find((id) => id && choices.has(id));
  const live = snapshot.radios.some((r) => r.radio_id === radio);
  return (
    <main className="station-boards">
      <header className="board-heading">
        <div>
          <p>station bulletin boards</p>
          <h1>boards</h1>
        </div>
        <label>
          radio
          <select
            value={radio ?? ''}
            onChange={(e) => {
              setChoice(e.target.value);
            }}
          >
            {!radio && <option value="">no radio</option>}
            {[...choices].map(([id, name]) => (
              <option key={id} value={id}>
                {name} · {id.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
      </header>
      {radio ? (
        <BoardsForRadio
          key={radio}
          {...{ api, profile, radio, run, disabled, live }}
          cursor={snapshot.cursor}
        />
      ) : (
        <p>connect a radio, then enroll a known board host.</p>
      )}
    </main>
  );
}

function BoardsForRadio(props: BoardContext) {
  const { profile, radio, cursor, api, run, disabled } = props;
  const [hosts, setHosts] = useState<readonly Host[]>([]),
    [selected, setSelected] = useState(''),
    [enrolling, setEnrolling] = useState(false);
  const [loading, setLoading] = useState(true),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void api
      .boardHosts(profile, radio)
      .then((res) => {
        if (active) {
          setHosts(res.hosts);
          setLoading(false);
          setError('');
        }
      })
      .catch((cause: unknown) => {
        if (active) {
          setError(describeFailure(cause));
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [api, profile, radio, cursor]);
  const host = hosts.find((h) => h.host_key === selected) ?? hosts[0];
  return (
    <>
      <div className="board-hosts">
        <label>
          board host
          <select
            value={host?.host_key ?? ''}
            onChange={(e) => {
              setSelected(e.target.value);
              setEnrolling(false);
            }}
          >
            {!host && <option value="">no enrolled hosts</option>}
            {hosts.map((h) => (
              <option key={h.host_key} value={h.host_key}>
                {h.name} · {h.host_key.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() => {
            setEnrolling((p) => !p);
          }}
        >
          {enrolling ? 'close enrollment' : 'enroll host'}
        </button>
      </div>
      {error && (
        <p role="alert" className="station-error">
          {error}
        </p>
      )}
      {(enrolling || (!loading && !host)) && (
        <BoardEnroll
          {...{ api, profile, radio, run, disabled }}
          done={(key) => {
            setSelected(key);
            setEnrolling(false);
          }}
        />
      )}
      {host && !enrolling && <BoardReader key={host.host_key} {...props} host={host} />}
    </>
  );
}

function BoardReader({
  api,
  profile,
  radio,
  cursor,
  run,
  disabled,
  live,
  host,
}: BoardContext & { host: Host }) {
  const [section, setSection] = useState<BoardSection>('discussion');
  const [entry, setEntry] = useState<{ id: string; subject: string } | null>(null);
  const [indexOffsets, setIndexOffsets] = useState([0]),
    [readOffsets, setReadOffsets] = useState([0]);
  const [index, setIndex] = useState<Page | null>(null),
    [page, setPage] = useState<Page | null>(null);
  const [activity, setActivity] = useState<Requests>([]),
    [error, setError] = useState('');
  const [editor, setEditor] = useState<'new' | 'reply' | null>(null);
  const offset = indexOffsets.at(-1) ?? 0,
    readOffset = readOffsets.at(-1) ?? 0;
  const hostKey = host.host_key;
  useEffect(() => {
    let active = true;
    void Promise.all([
      api.boardPage(profile, radio, hostKey, section, offset),
      entry
        ? api.boardPage(profile, radio, hostKey, section, readOffset, entry.id)
        : Promise.resolve(null),
      api.boardActivity(profile, radio, hostKey),
    ])
      .then(([list, post, requests]) => {
        if (active) {
          setIndex(list);
          setPage(post);
          setActivity(requests.requests);
          setError('');
        }
      })
      .catch((cause: unknown) => {
        if (active) setError(describeFailure(cause));
      });
    return () => {
      active = false;
    };
  }, [api, profile, radio, hostKey, section, entry, offset, readOffset, cursor]);
  const waiting = activity.some((a) => a.state === 'accepted' || a.state === 'awaiting_receipt');
  const unavailable = disabled || !live || waiting;
  const fetchPage = (thread: boolean) =>
    run({
      kind: 'board.fetch',
      radio_id: radio,
      host_key: hostKey,
      section,
      offset: thread ? readOffset : offset,
      ...(thread && entry ? { entry: entry.id } : {}),
    });
  const select = (next: { id: string; subject: string }) => {
    setEntry(next);
    setPage(null);
    setEditor(null);
    setReadOffsets([0]);
  };
  const fresh = (result: Page | null) =>
    result?.observed_at != null ? 'cached ' + when(result.observed_at) : 'no cached page';
  return (
    <>
      <div className="board-toolbar">
        <nav aria-label="board sections">
          {(['discussion', 'bulletin'] as const).map((s) => (
            <button
              key={s}
              aria-current={section === s ? 'page' : undefined}
              onClick={() => {
                setSection(s);
                setEntry(null);
                setIndex(null);
                setPage(null);
                setIndexOffsets([0]);
                setReadOffsets([0]);
                setEditor(null);
              }}
            >
              {s === 'discussion' ? 'discussions' : 'bulletins'}
            </button>
          ))}
        </nav>
        <button
          disabled={unavailable}
          onClick={() => {
            setEditor('new');
          }}
        >
          new post
        </button>
      </div>
      {!live && <p className="board-note">radio disconnected · reading cached board pages</p>}
      {error && (
        <p className="station-error" role="alert">
          {error}
        </p>
      )}
      <div className="board-layout">
        <section className="board-index">
          <h2>{host.name}</h2>
          <p>{fresh(index)}</p>
          <button
            disabled={unavailable}
            onClick={() => {
              void fetchPage(false);
            }}
          >
            fetch index from host
          </button>
          {index?.page?.rows.map(
            (row) =>
              'entry' in row && (
                <button
                  className="board-entry"
                  key={row.entry}
                  aria-current={entry?.id === row.entry ? 'true' : undefined}
                  onClick={() => {
                    select({ id: row.entry, subject: row.subject });
                  }}
                >
                  <strong>{row.subject}</strong>
                  <small>
                    {row.replies} replies · {row.at}
                  </small>
                </button>
              ),
          )}
          {index?.page && !index.page.rows.length && <p>empty index page</p>}
          <BoardPaging
            offsets={indexOffsets}
            next={index?.page?.next}
            select={(stack) => {
              setIndex(null);
              setIndexOffsets(stack);
            }}
          />
        </section>
        <section className="board-thread">
          {editor ? (
            <BoardEditor
              key={editor === 'reply' ? entry?.id : 'new'}
              {...{ profile, radio, section, run }}
              host={hostKey}
              entry={editor === 'reply' ? entry?.id : undefined}
              disabled={unavailable}
              close={() => {
                setEditor(null);
              }}
            />
          ) : entry ? (
            <>
              <h2>{entry.subject}</h2>
              <p>{fresh(page)}</p>
              <div className="board-actions">
                <button
                  disabled={unavailable}
                  onClick={() => {
                    void fetchPage(true);
                  }}
                >
                  fetch thread from host
                </button>
                {section === 'discussion' && (
                  <button
                    disabled={unavailable}
                    onClick={() => {
                      setEditor('reply');
                    }}
                  >
                    reply
                  </button>
                )}
              </div>
              {page?.page?.rows.map(
                (row, i) =>
                  'body' in row && (
                    <article key={i}>
                      <strong>{row.author}</strong> <time>{row.at}</time>
                      <p>{row.body}</p>
                    </article>
                  ),
              )}
              {page?.page && !page.page.rows.length && <p>empty thread page</p>}
              <BoardPaging
                offsets={readOffsets}
                next={page?.page?.next}
                select={(stack) => {
                  setPage(null);
                  setReadOffsets(stack);
                }}
              />
            </>
          ) : (
            <div className="board-placeholder">
              <h2>select a thread</h2>
              <p>fetch the index to discover entries, or start a new post.</p>
            </div>
          )}
        </section>
      </div>
      <section className="board-activity">
        <h2>host activity</h2>
        {!activity.length && <p>no requests for this host yet</p>}
        {activity.map((op) => (
          <article key={op.operation_id}>
            <div>
              <strong>
                {op.command.subject || op.command.entry || op.command.kind.replace('board.', '')}
              </strong>
              <p>
                {receiptState[op.state]} · attempt {op.attempt} · {when(op.updated_at)}
              </p>
              {op.receipt?.kind === 'saved' && (
                <p>
                  {op.receipt.author} · {op.receipt.at} · {op.receipt.entry}
                </p>
              )}
              <small>request {op.request_id}</small>
            </div>
            {(op.state === 'unconfirmed' || op.state === 'failed') && (
              <button
                disabled={unavailable}
                onClick={() => {
                  void run({
                    kind: 'board.retry',
                    radio_id: radio,
                    host_key: hostKey,
                    operation_id: op.operation_id,
                    expected_attempt: op.attempt,
                  });
                }}
              >
                retry request
              </button>
            )}
          </article>
        ))}
      </section>
    </>
  );
}
function BoardPaging({
  offsets,
  next,
  select,
}: {
  offsets: readonly number[];
  next?: number | null;
  select: (stack: number[]) => void;
}) {
  return (
    <div className="board-actions">
      {offsets.length > 1 && (
        <button
          onClick={() => {
            select(offsets.slice(0, -1));
          }}
        >
          previous page
        </button>
      )}
      {next != null && (
        <button
          onClick={() => {
            select([...offsets, next]);
          }}
        >
          next page
        </button>
      )}
    </div>
  );
}
import { deviceName } from './radioChoices';
