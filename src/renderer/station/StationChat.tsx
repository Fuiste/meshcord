import './reportComposer.css';

import { useEffect, useRef, useState } from 'react';

import { getByteLength } from '../../shared/mecp/engine';
import { chatPacketBudget } from '../../shared/mecp/reportDraft';
import { parseEnvelope } from '../../shared/meshcordMedia/wire';
import { isChannelScope } from '../../shared/stationChannelScope';
import type {
  StationDesktopApi,
  StationDesktopHistory,
  StationDesktopSnapshot,
  StationSearchHit,
} from '../../shared/stationDesktop';
import { StationMedia } from './StationMedia';
import { StationReportComposer } from './StationReportComposer';
import { describeFailure, type RunCommand } from './StationWorkspace';
import { useClockFormat } from './useClockFormat';

const day = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const states: Record<string, string> = {
  accepted: 'queued',
  dispatching: 'sending',
  listening: 'listening for repeats',
  quiet: 'no repeats heard',
  heard: 'repeat heard',
  incomplete: 'observation interrupted',
  outcome_unknown: 'outcome unknown',
  failed: 'send failed',
  awaiting_ack: 'awaiting direct acknowledgement',
  acknowledged: 'acknowledged',
  ack_timeout: 'acknowledgement timed out',
};

export function StationChat({
  api,
  profile,
  conversation,
  radio,
  cursor,
  disabled,
  stationOffline,
  run,
  back,
  searchHit,
  visible,
}: {
  api: StationDesktopApi;
  profile: string;
  conversation: StationDesktopSnapshot['conversations'][number];
  radio: string | undefined;
  cursor: string;
  disabled: boolean;
  stationOffline: boolean;
  run: RunCommand;
  back: () => void;
  searchHit: StationSearchHit | null;
  visible: boolean;
}) {
  const draftKey = 'meshcord.station.draft.' + profile + '.' + conversation.conversation_id;
  const direct = conversation.kind === 'direct';
  const room = conversation.peer_type === 3;
  const role = conversation.room_role;
  const writable = !room || role === 'readwrite' || role === 'admin';
  const time = useClockFormat();
  const marker = direct ? '@' : '#';
  const [draft, setDraft] = useState(() => localStorage.getItem(draftKey) ?? '');
  const scopeKey = draftKey + '.scope';
  const [channelScope, setChannelScope] = useState(() => localStorage.getItem(scopeKey) ?? '');
  const [scopeEditor, setScopeEditor] = useState(false);
  const [before, setBefore] = useState<string | undefined>(searchHit?.message_id);
  const [history, setHistory] = useState<StationDesktopHistory | null>(null);
  const [failure, setFailure] = useState('');
  const [mediaSelection, setMediaSelection] = useState<'all' | number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const readAttempt = useRef<string | undefined>(undefined);
  const latest = before ? '' : cursor;
  const id = conversation.conversation_id;
  useEffect(() => {
    if (!visible) return;
    let current = true;
    void api
      .history(profile, id, before)
      .then((result) => {
        if (current) {
          setHistory(result);
          if (
            typeof result.imported_draft === 'string' &&
            localStorage.getItem(draftKey) === null
          ) {
            localStorage.setItem(draftKey, result.imported_draft);
            setDraft(result.imported_draft);
          }
          setFailure('');
        }
      })
      .catch((error: unknown) => {
        if (current) setFailure(describeFailure(error));
      });
    return () => {
      current = false;
    };
  }, [api, profile, id, before, latest, draftKey, visible]);
  useEffect(() => {
    const transcript = list.current;
    if (visible && transcript && !before && follow.current)
      transcript.scrollTop = transcript.scrollHeight;
  }, [history, before, visible]);
  const newest = history?.messages[0]?.message_id;
  useEffect(() => {
    const transcript = list.current;
    if (
      !transcript ||
      !visible ||
      !newest ||
      before ||
      disabled ||
      !conversation.unread_count ||
      newest !== conversation.last_message_id
    )
      return;
    const markVisible = () => {
      if (
        readAttempt.current === newest ||
        !document.hasFocus() ||
        document.visibilityState !== 'visible' ||
        !transcript.getClientRects().length ||
        transcript.scrollHeight - transcript.scrollTop - transcript.clientHeight > 3
      )
        return;
      readAttempt.current = newest;
      void run({
        kind: 'chat.read',
        radio_id: conversation.radio_id,
        conversation_id: id,
        message_id: newest,
      }).then((ok) => {
        if (!ok && readAttempt.current === newest) readAttempt.current = undefined;
      });
    };
    const timer = setTimeout(markVisible, 250);
    transcript.addEventListener('scroll', markVisible);
    window.addEventListener('focus', markVisible);
    document.addEventListener('visibilitychange', markVisible);
    return () => {
      clearTimeout(timer);
      transcript.removeEventListener('scroll', markVisible);
      window.removeEventListener('focus', markVisible);
      document.removeEventListener('visibilitychange', markVisible);
    };
  }, [
    before,
    conversation.last_message_id,
    conversation.radio_id,
    conversation.unread_count,
    disabled,
    id,
    newest,
    run,
    visible,
  ]);
  const messages = history ? [...history.messages].reverse() : [];
  const viewingMatch = !!searchHit && before === searchHit.message_id;
  if (viewingMatch && history) messages.push({ ...searchHit, latest_attempt: null });
  const highlighted = useRef<HTMLElement>(null);
  useEffect(() => {
    if (history && viewingMatch) highlighted.current?.scrollIntoView({ block: 'nearest' });
  }, [history, viewingMatch]);
  const canTransmit = !!radio && conversation.active && writable && !stationOffline;
  const budget = chatPacketBudget(direct, radio);
  const bytes = getByteLength(draft.trim());
  const scopeValid = direct || channelScope === '' || isChannelScope(channelScope);
  const canSend = canTransmit && !disabled && bytes <= budget && scopeValid;
  const save = (text: string) => {
    setDraft(text);
    // An explicitly cleared draft must stay empty when imported history is loaded again.
    localStorage.setItem(draftKey, text);
  };
  async function submit() {
    if (!draft.trim() || !canSend) return;
    if (
      await run({
        kind: 'chat.send',
        radio_id: conversation.radio_id,
        conversation_id: id,
        text: draft.trim(),
        ...(!direct && channelScope ? { channel_scope: channelScope } : {}),
      })
    ) {
      if (localStorage.getItem(draftKey) === draft) save('');
      setBefore(undefined);
      follow.current = true;
    }
  }
  return (
    <section className="station-chat" data-conversation-id={id}>
      <header className="station-chat-head">
        <button className="station-back" onClick={back}>
          ‹ conversations
        </button>
        <div>
          <h1>
            <span aria-hidden>{marker}</span> {conversation.name || 'unnamed conversation'}
          </h1>
          <p>
            {radio || conversation.radio_id.slice(0, 12)} ·{' '}
            {conversation.active
              ? room
                ? role === 'admin'
                  ? 'room · administrator'
                  : role === 'readwrite'
                    ? 'room · read and write'
                    : role === 'readonly'
                      ? 'room · read only'
                      : 'room · not joined'
                : direct
                  ? 'direct message'
                  : 'channel ' + String(conversation.channel_index)
              : 'archived conversation'}
          </p>
        </div>
        {conversation.unread_count > 0 && conversation.last_message_id && (
          <button
            disabled={disabled}
            onClick={async () => {
              if (conversation.last_message_id)
                await run({
                  kind: 'chat.read',
                  radio_id: conversation.radio_id,
                  conversation_id: id,
                  message_id: conversation.last_message_id,
                });
            }}
          >
            mark read
          </button>
        )}
        <button
          disabled={disabled}
          aria-pressed={!!conversation.muted}
          onClick={async () => {
            await run({
              kind: 'chat.mute',
              radio_id: conversation.radio_id,
              conversation_id: id,
              muted: !conversation.muted,
            });
          }}
        >
          {conversation.muted ? 'unmute conversation' : 'mute conversation'}
        </button>
      </header>
      <div
        className="station-transcript"
        ref={list}
        onScroll={() => {
          const el = list.current;
          if (el) follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 64;
        }}
        role="region"
        aria-label="message history"
        /* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users scroll this transcript independently of the composer. */
        tabIndex={0}
      >
        {history?.next && (
          <button
            className="station-page"
            onClick={() => {
              setBefore(history.next ?? undefined);
              if (list.current) list.current.scrollTop = 0;
            }}
          >
            older messages
          </button>
        )}
        {before && (
          <button
            className="station-page"
            onClick={() => {
              follow.current = true;
              setBefore(undefined);
            }}
          >
            newest messages
          </button>
        )}
        {failure && (
          <p role="alert" className="station-error">
            {failure}
          </p>
        )}
        {messages.length === 0 && (
          <p className="station-caption">
            {history ? 'no messages in this channel yet' : 'loading messages…'}
          </p>
        )}
        {messages.map((m, index) => {
          const prior = messages[index - 1];
          const date = day.format(m.timestamp);
          const newDay = !prior || day.format(prior.timestamp) !== date;
          const grouped =
            !!prior &&
            !newDay &&
            prior.sender === m.sender &&
            prior.direction === m.direction &&
            m.timestamp >= prior.timestamp &&
            m.timestamp - prior.timestamp < 300000;
          const author = m.direction === 'outbound' ? 'you' : m.sender || 'unknown sender';
          const evidence = m.latest_attempt;
          const media = parseEnvelope(m.text);
          return (
            <article
              key={m.message_id}
              className="station-message"
              data-message-id={m.message_id}
              data-grouped={grouped}
              ref={viewingMatch && searchHit?.message_id === m.message_id ? highlighted : undefined}
              data-match={viewingMatch && searchHit?.message_id === m.message_id ? true : undefined}
            >
              {viewingMatch && searchHit?.message_id === m.message_id && (
                <small>search match</small>
              )}
              {newDay && <div className="station-date">{date}</div>}
              {!grouped && (
                <header>
                  <strong>{author}</strong>{' '}
                  <time dateTime={new Date(m.timestamp).toISOString()}>
                    {time.format(m.timestamp)}
                  </time>
                </header>
              )}
              <p aria-label={grouped ? author + ' at ' + time.format(m.timestamp) : undefined}>
                {media ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMediaSelection(media.sid);
                    }}
                  >
                    {media.kind === 'photo' ? 'photo' : 'voice clip'} ·{' '}
                    {media.caption ||
                      (media.kind === 'voice'
                        ? String(media.measure) + ' s'
                        : String(media.packets) + ' packets')}
                  </button>
                ) : (
                  m.text
                )}
              </p>
              {evidence && (
                <div className="station-evidence" data-state={evidence.state}>
                  {states[evidence.state] ?? evidence.state} · attempt {evidence.attempt}
                  {m.channel_scope && <> · {m.channel_scope}</>}
                  {evidence.state === 'quiet' && (
                    <button
                      disabled={!canTransmit || disabled}
                      onClick={async () => {
                        await run({
                          kind: 'chat.retry',
                          radio_id: conversation.radio_id,
                          message_id: m.message_id,
                          expected_attempt: evidence.attempt,
                        });
                      }}
                    >
                      re-send message
                    </button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {visible && (
        <StationMedia
          key={draftKey + String(mediaSelection)}
          api={api}
          profile={profile}
          radioId={conversation.radio_id}
          conversationId={id}
          direct={direct}
          canPublish={canTransmit}
          cursor={cursor}
          selection={mediaSelection}
          select={setMediaSelection}
        />
      )}
      {conversation.active && writable && (
        <StationReportComposer
          draft={draft}
          direct={direct}
          radioName={radio}
          apply={(text) => {
            save(text);
            document.getElementById('station-compose')?.focus();
          }}
        />
      )}
      {!direct && conversation.active && scopeEditor && (
        <label className="station-compose-note">
          channel send scope
          <input
            aria-label="channel send scope"
            value={channelScope}
            placeholder="radio default"
            list="channel-scope-choices"
            maxLength={31}
            onChange={(e) => {
              const value = e.target.value;
              setChannelScope(value);
              localStorage.setItem(scopeKey, value);
            }}
          />
          <datalist id="channel-scope-choices">
            <option value="unscoped" />
          </datalist>
          <small>
            {scopeValid
              ? 'leave blank for the radio default, enter #region or select unscoped'
              : 'use #region up to 31 utf-8 bytes, or unscoped'}
          </small>
        </label>
      )}
      <form
        className="station-compose"
        onSubmit={async (e) => {
          e.preventDefault();
          await submit();
        }}
      >
        <label className="station-visually-hidden" htmlFor="station-compose">
          message {conversation.name}
        </label>
        <textarea
          id="station-compose"
          rows={2}
          maxLength={255}
          value={draft}
          placeholder={'message ' + marker + conversation.name + '…'}
          onChange={(e) => {
            save(e.target.value);
          }}
          onKeyDown={async (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              await submit();
            }
          }}
        />
        {!direct && conversation.active && (
          <button
            type="button"
            aria-label="change channel send scope"
            aria-expanded={scopeEditor}
            onClick={() => {
              setScopeEditor(!scopeEditor);
            }}
          >
            {channelScope || 'scope'}
          </button>
        )}
        <button className="station-primary" disabled={!canSend || !draft.trim()}>
          send
        </button>
      </form>
      {bytes >= budget - 20 && (
        <p className="station-compose-note" role="status">
          {bytes} / {budget} bytes{bytes > budget ? ' · shorten this message to send' : ''}
        </p>
      )}
      {(!radio || !conversation.active || !writable) && (
        <p className="station-compose-note">
          {!conversation.active
            ? 'archived conversation · read only'
            : !radio
              ? 'connect this radio to send'
              : role === 'readonly'
                ? 'this room granted read-only access'
                : 'join this host in rooms to send'}
        </p>
      )}
    </section>
  );
}
