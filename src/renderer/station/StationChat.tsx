import './reportComposer.css';
import './receptionLabels.css';
import './messageAttention.css';
import './stationObservations.css';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { getByteLength } from '../../shared/mecp/engine';
import { chatPacketBudget } from '../../shared/mecp/reportDraft';
import { parseEnvelope } from '../../shared/meshcordMedia/wire';
import {
  formatMeshcoreWireMention,
  parseMeshcoreBracketPrefix,
} from '../../shared/meshcoreReplyWire';
import { isChannelScope } from '../../shared/stationChannelScope';
import type {
  StationDesktopApi,
  StationDesktopHistory,
  StationDesktopSnapshot,
  StationSearchHit,
} from '../../shared/stationDesktop';
import { chatterIdentity } from './chatterContour';
import { presentChatTimeline } from './chatTimeline';
import { conversationLabel } from './conversationLabel';
import { ConversationMute } from './ConversationMute';
import { messagePreviewText } from './messageAttention';
import { RemoveChannelButton } from './RemoveChannelButton';
import { StationAvatar } from './StationAvatar';
import { StationIcon } from './StationIcon';
import { StationMedia } from './StationMedia';
import { StationMessageActions, StationMessageArticle } from './StationMessageActions';
import { StationMessageDetails } from './StationMessageDetails';
import { StationMessageText } from './StationMessageText';
import { type ChatRow, isAnalyzerOnly, reactionParents, reactionText } from './stationMessageWire';
import { StationPhoto } from './StationPhoto';
import { StationReportComposer } from './StationReportComposer';
import { describeFailure, type RunCommand } from './StationWorkspace';
import { useClockFormat } from './useClockFormat';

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
  removeChannel,
  openAnalyzers,
  searchHit,
  visible,
  recentHistory,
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
  removeChannel: () => void;
  openAnalyzers?: () => void;
  searchHit: StationSearchHit | null;
  visible: boolean;
  recentHistory?: Map<string, StationDesktopHistory>;
}) {
  const draftKey = 'meshcord.station.draft.' + profile + '.' + conversation.conversation_id;
  const direct = conversation.kind === 'direct';
  const room = conversation.peer_type === 3;
  const role = conversation.room_role;
  const writable = !room || role === 'readwrite' || role === 'admin';
  const time = useClockFormat();
  const marker = direct ? '@' : '#';
  const displayName = conversationLabel(conversation.name, !direct);
  const [draft, setDraft] = useState(() => localStorage.getItem(draftKey) ?? '');
  const [inspected, setInspected] = useState<ChatRow | null>(null);
  const replyKey = draftKey + '.reply';
  const [reply, setReply] = useState(() => localStorage.getItem(replyKey) ?? '');
  const sending = useRef(false);
  const chooseReply = (prefix: string) => {
    setReply(prefix);
    if (prefix) localStorage.setItem(replyKey, prefix);
    else localStorage.removeItem(replyKey);
  };
  const scopeKey = draftKey + '.scope';
  const [channelScope, setChannelScope] = useState(() => localStorage.getItem(scopeKey) ?? '');
  const [scopeEditor, setScopeEditor] = useState(false);
  const [before, setBefore] = useState<string | undefined>(searchHit?.message_id);
  const [searchMessage, setSearchMessage] = useState<ChatRow>();
  const [history, setHistory] = useState<StationDesktopHistory | null>(() =>
    searchHit ? null : (recentHistory?.get(conversation.conversation_id) ?? null),
  );
  const [failure, setFailure] = useState('');
  const [mediaSelection, setMediaSelection] = useState<'all' | number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const readAttempt = useRef<string | undefined>(undefined);
  const analyzerAware = openAnalyzers !== undefined;
  const latest = before && !analyzerAware && !history?.photo_attachments ? '' : cursor;
  const matchId = analyzerAware && before === searchHit?.message_id ? before : undefined;
  const id = conversation.conversation_id;
  useEffect(() => {
    if (!visible) return;
    let current = true;
    void Promise.all([
      api.history(profile, id, before),
      matchId ? api.message(profile, matchId) : undefined,
    ])
      .then(([result, match]) => {
        if (current) {
          setSearchMessage(match);
          if (recentHistory && !before) {
            recentHistory.delete(id);
            recentHistory.set(id, result);
            if (recentHistory.size > 8) recentHistory.delete(recentHistory.keys().next().value!);
          }
          setHistory(result);
          if (localStorage.getItem(draftKey) === null) {
            const memberDrafts = new Set(
              (result.merged_conversation_ids ?? [])
                .map((member) =>
                  localStorage.getItem('meshcord.station.draft.' + profile + '.' + member),
                )
                .filter((value): value is string => value !== null),
            );
            const recovered =
              memberDrafts.size === 0
                ? result.imported_draft
                : memberDrafts.size === 1
                  ? [...memberDrafts][0]
                  : undefined;
            if (typeof recovered === 'string') {
              localStorage.setItem(draftKey, recovered);
              setDraft(recovered);
            }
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
  }, [api, profile, id, before, latest, matchId, draftKey, visible, recentHistory]);
  useLayoutEffect(() => {
    const transcript = list.current;
    if (visible && transcript && !before && follow.current)
      transcript.scrollTop = transcript.scrollHeight;
  }, [history, before, visible]);
  const latestRow = history?.messages[0];
  const newest = latestRow?.message_id;
  const shadowAtTail = latestRow !== undefined && isAnalyzerOnly(latestRow);
  useEffect(() => {
    const transcript = list.current;
    if (
      !transcript ||
      !visible ||
      !newest ||
      before ||
      disabled ||
      (!conversation.unread_count && !shadowAtTail) ||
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
    shadowAtTail,
    run,
    visible,
  ]);
  const viewingMatch = !!searchHit && before === searchHit.message_id;
  const messages = useMemo(() => {
    const page = history ? [...history.messages].reverse() : [];
    if (viewingMatch && history && searchHit)
      page.push(searchMessage ?? { ...searchHit, latest_attempt: null });
    return page;
  }, [history, viewingMatch, searchHit, searchMessage]);
  const localName = radio || history?.local_radio_name;
  const timeline = useMemo(
    () => presentChatTimeline(messages, localName, history?.reply_owners),
    [messages, localName, history?.reply_owners],
  );
  const touchActions = window.matchMedia?.('(hover: none)').matches ?? false;
  const highlighted = useRef<HTMLElement>(null);
  useEffect(() => {
    if (history && viewingMatch) highlighted.current?.scrollIntoView({ block: 'nearest' });
  }, [history, viewingMatch]);
  const canTransmit = !!radio && conversation.active && writable && !stationOffline;
  const budget = chatPacketBudget(direct, radio);
  // Drafts saved by older clients may include a timestamp inside the reply marker.
  const replyTarget = parseMeshcoreBracketPrefix(reply).targetName;
  const wireDraft =
    (replyTarget ? formatMeshcoreWireMention(replyTarget) + ' ' : '') + draft.trim();
  const bytes = getByteLength(wireDraft);
  const authorOf = useCallback(
    (m: ChatRow) =>
      m.direction === 'outbound'
        ? localName || m.sender
        : direct && !room && m.sender === conversation.peer_key
          ? conversation.name
          : m.sender,
    [localName, direct, room, conversation.peer_key, conversation.name],
  );
  const parents = useMemo(
    () =>
      timeline.some((entry) => entry.reaction)
        ? reactionParents(messages, authorOf, direct)
        : undefined,
    [timeline, messages, authorOf, direct],
  );
  const detail =
    inspected && (messages.find((row) => row.message_id === inspected.message_id) ?? inspected);
  const scopeValid = direct || channelScope === '' || isChannelScope(channelScope);
  const canSend = canTransmit && !disabled && bytes <= budget && scopeValid;
  const save = (text: string) => {
    setDraft(text);
    // An explicitly cleared draft must stay empty when imported history is loaded again.
    localStorage.setItem(draftKey, text);
  };
  async function transmit(text: string) {
    if (
      !canTransmit ||
      disabled ||
      !scopeValid ||
      sending.current ||
      !text.trim() ||
      getByteLength(text) > budget
    )
      return false;
    sending.current = true;
    try {
      return await run({
        kind: 'chat.send',
        radio_id: conversation.radio_id,
        conversation_id: id,
        text,
        ...(!direct && channelScope ? { channel_scope: channelScope } : {}),
      });
    } finally {
      sending.current = false;
    }
  }
  async function submit() {
    if (!draft.trim() || !canSend) return;
    if (await transmit(wireDraft)) {
      if (localStorage.getItem(draftKey) === draft) save('');
      if (localStorage.getItem(replyKey) === reply) chooseReply('');
      setBefore(undefined);
      follow.current = true;
      if (list.current) list.current.scrollTop = list.current.scrollHeight;
    }
  }
  return (
    <section className="station-chat" data-conversation-id={id}>
      <header className="station-chat-head">
        <button className="station-back" onClick={back}>
          ‹ conversations
        </button>
        <span className="station-channel-mark">
          <StationIcon name={direct ? (room ? 'rooms' : 'direct') : 'hash'} />
        </span>
        <div>
          <h1>
            <span className="station-visually-hidden">{marker} </span>
            {displayName}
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
        <ConversationMute conversation={conversation} disabled={disabled} run={run} />
        {openAnalyzers && !direct && conversation.active && (
          <button
            type="button"
            aria-label="observation sources"
            title="observation sources"
            onClick={openAnalyzers}
          >
            <StationIcon name="observations" />
          </button>
        )}
        <RemoveChannelButton
          channel={conversation}
          connected={!!radio}
          busy={disabled}
          onClick={removeChannel}
        />
        <button
          type="button"
          aria-label="toggle message details"
          aria-expanded={!!detail}
          disabled={!messages.length}
          onClick={() => {
            setInspected(detail ? null : (messages.at(-1) ?? null));
          }}
        >
          <StationIcon name="tools" />
        </button>
      </header>
      <div className="station-chat-split">
        <div className="station-chat-content">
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
            {timeline.map((entry) => {
              const {
                message: m,
                quoted,
                parts,
                attention,
                heading,
                grouped,
                displayClock,
                reaction,
              } = entry;
              const author = m.direction === 'outbound' ? 'you' : m.sender || 'unknown sender';
              const evidence = m.latest_attempt;
              const media = parseEnvelope(m.text);
              const shadow = isAnalyzerOnly(m);
              const parent = reaction ? parents?.get(reaction.targetHash) : undefined;
              return (
                <StationMessageArticle
                  key={m.message_id}
                  touchActions={touchActions}
                  className="station-message"
                  data-message-id={m.message_id}
                  data-shadow={shadow || undefined}
                  data-direction={m.direction}
                  data-attention={attention}
                  data-grouped={grouped}
                  ref={
                    viewingMatch && searchHit?.message_id === m.message_id ? highlighted : undefined
                  }
                  data-match={
                    viewingMatch && searchHit?.message_id === m.message_id ? true : undefined
                  }
                >
                  {viewingMatch && searchHit?.message_id === m.message_id && (
                    <small>search match</small>
                  )}
                  {heading && <div className="station-date">{heading}</div>}
                  <div className="station-msg-layout">
                    {!grouped && <StationAvatar identity={chatterIdentity(m, conversation)} />}
                    <div className="station-msg-body">
                      <StationMessageActions
                        message={m}
                        canReply={conversation.active && writable}
                        details={() => {
                          setInspected(m);
                        }}
                        enabled={canTransmit && !disabled && scopeValid}
                        author={authorOf(m)}
                        budget={budget}
                        reply={() => {
                          chooseReply(formatMeshcoreWireMention(authorOf(m)));
                          document.getElementById('station-compose')?.focus();
                        }}
                        react={(glyph) => {
                          void transmit(reactionText(m, authorOf(m), direct, glyph));
                        }}
                        ack={(wire) => {
                          void transmit(wire);
                        }}
                        copy={(text) => {
                          void api.copyMessageText(text).catch(() => {
                            setFailure('could not copy the message');
                          });
                        }}
                      />
                      {!grouped && (
                        <header>
                          <strong>{author}</strong>{' '}
                          {displayClock && (
                            <time
                              dateTime={displayClock.toISOString()}
                              title={
                                shadow
                                  ? 'first seen by the station'
                                  : m.observed_at === null
                                    ? 'sender time · ' + new Date(m.timestamp).toLocaleString()
                                    : undefined
                              }
                            >
                              {!shadow && m.observed_at === null && 'sent '}
                              {time.format(displayClock)}
                            </time>
                          )}
                        </header>
                      )}
                      <p
                        aria-label={
                          grouped && displayClock
                            ? author + ' at ' + time.format(displayClock)
                            : undefined
                        }
                      >
                        {attention && (
                          <small className="station-attention-label">
                            {attention === 'reply' ? 'replied to you' : 'mentioned you'}
                          </small>
                        )}
                        {shadow && media ? (
                          media.caption || (media.kind === 'photo' ? 'photo offer' : 'voice clip')
                        ) : media?.kind === 'photo' ? (
                          media.caption
                        ) : media ? (
                          <button
                            type="button"
                            onClick={() => {
                              setMediaSelection(media.sid);
                            }}
                          >
                            voice clip · {media.caption || String(media.measure) + ' s'}
                          </button>
                        ) : reaction ? (
                          <>
                            <small className="station-wire-context">
                              {parent
                                ? 'reacted to ' +
                                  authorOf(parent) +
                                  ' · ' +
                                  messagePreviewText(parent.text).slice(0, 64)
                                : 'reaction to an earlier message'}
                            </small>
                            {reaction.emoji}
                          </>
                        ) : quoted.hadBracketPrefix ? (
                          <>
                            {attention !== 'reply' && (
                              <small className="station-wire-context">
                                ↳ {quoted.targetName || 'reply'}
                              </small>
                            )}
                            <StationMessageText api={api} parts={parts} allowPreview={!shadow} />
                          </>
                        ) : (
                          <StationMessageText api={api} parts={parts} allowPreview={!shadow} />
                        )}
                      </p>
                      {shadow && (
                        <button
                          className="station-shadow-label"
                          type="button"
                          aria-label="analyzer only · message details"
                          onClick={() => {
                            setInspected(m);
                          }}
                        >
                          <StationIcon name="observations" /> analyzer only
                        </button>
                      )}
                      {visible && !shadow && media?.kind === 'photo' && (
                        <StationPhoto
                          api={api}
                          profile={profile}
                          offer={media}
                          item={history?.photo_attachments?.[m.message_id]}
                          active={
                            conversation.active &&
                            history?.photo_attachments?.[m.message_id]?.conversation_id === id
                          }
                          connected={canTransmit && !disabled}
                          direct={direct}
                        />
                      )}
                      {!shadow && m.reception && (
                        <small className="station-reading-labels" aria-label="radio reception">
                          {m.reception.hops != null && (
                            <span data-field="hops">
                              {m.reception.hops} {m.reception.hops === 1 ? 'hop' : 'hops'}
                            </span>
                          )}
                          {m.reception.snr_db != null && (
                            <span data-field="snr">snr {m.reception.snr_db} dB</span>
                          )}
                          {m.reception.rssi_dbm != null && (
                            <span data-field="rssi">rssi {m.reception.rssi_dbm} dBm</span>
                          )}
                          {m.reception.heard_count != null && (
                            <span data-field="heard">heard {m.reception.heard_count}×</span>
                          )}
                        </small>
                      )}
                      {evidence && (
                        <div className="station-evidence" data-state={evidence.state}>
                          <button
                            className="station-delivery-state"
                            type="button"
                            aria-label="send details"
                            onClick={() => {
                              setInspected(m);
                            }}
                          >
                            {states[evidence.state] ?? evidence.state}
                          </button>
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
                    </div>
                  </div>
                </StationMessageArticle>
              );
            })}
          </div>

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
          {reply && (
            <div className="station-reply-preview">
              <span>
                replying to {replyTarget || 'message'}
                {radio && <small className="station-reply-route"> · send via {radio}</small>}
              </span>
              <button
                type="button"
                aria-label="cancel reply"
                onClick={() => {
                  chooseReply('');
                }}
              >
                cancel
              </button>
            </div>
          )}
          <div className="station-composer-box">
            {visible && (
              <StationMedia
                key={draftKey + String(mediaSelection)}
                api={api}
                profile={profile}
                radioId={conversation.radio_id}
                conversationId={id}
                direct={direct}
                active={conversation.active}
                canPublish={canTransmit}
                cursor={cursor}
                selection={mediaSelection}
                select={setMediaSelection}
              />
            )}
            <form
              id="station-send-form"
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
                placeholder={'message ' + marker + displayName + '…'}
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
            </form>
            <div className="station-compose-toolbar">
              <button
                className="station-icon-button"
                title="attachments"
                aria-label="attachments"
                type="button"
                aria-expanded={mediaSelection !== null}
                onClick={() => {
                  setMediaSelection(mediaSelection === null ? 'all' : null);
                }}
              >
                <StationIcon name="attachment" />
              </button>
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
              <button
                type="submit"
                form="station-send-form"
                className="station-primary station-send"
                title={radio ? 'send via ' + radio : undefined}
                disabled={!canSend || !draft.trim()}
              >
                <StationIcon name="send" />
                send
                {!reply && radio && messages.some((row) => row.observation) && (
                  <small aria-hidden="true">via {radio}</small>
                )}
              </button>
            </div>
          </div>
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
        </div>
        {detail && (
          <StationMessageDetails
            row={detail}
            api={api}
            profile={profile}
            channelSend={!direct && detail.direction === 'outbound'}
            radio={radio || conversation.radio_id.slice(0, 12)}
            channel={conversation.name}
            state={
              detail.latest_attempt
                ? (states[detail.latest_attempt.state] ?? detail.latest_attempt.state)
                : ''
            }
            close={() => {
              setInspected(null);
            }}
          />
        )}
      </div>
    </section>
  );
}
