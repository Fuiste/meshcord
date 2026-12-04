import './messageActions.css';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

import { MESHCORE_OPEN_REACTION_EMOJIS } from '../../shared/meshcoreOpenReactionWire';
import { StationIcon } from './StationIcon';
import type { ChatRow } from './stationMessageWire';

const emoji = [...new Set(MESHCORE_OPEN_REACTION_EMOJIS)];

function ReactionPicker({ onPick, close }: { onPick: (glyph: string) => void; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => {
      el?.close();
    };
  }, []);
  return (
    <dialog
      ref={dialog}
      className="station-reactions-dialog"
      aria-label="choose a reaction"
      onCancel={close}
    >
      <header>
        <strong>react to message</strong>
        <button type="button" onClick={close}>
          close
        </button>
      </header>
      <div>
        {emoji.map((glyph) => (
          <button
            type="button"
            key={glyph}
            aria-label={'react with ' + glyph}
            onClick={() => {
              onPick(glyph);
            }}
          >
            {glyph}
          </button>
        ))}
      </div>
    </dialog>
  );
}

export function StationMessageActions({
  message,
  enabled,
  canReply,
  report,
  reply,
  react,
  ack,
  copy,
  details,
}: {
  message: ChatRow;
  enabled: boolean;
  canReply: boolean;
  details: () => void;
  report: string | null;
  reply: () => void;
  react: (glyph: string) => void;
  ack: (wire: string) => void;
  copy: (text: string) => void;
}) {
  const [picking, setPicking] = useState(false);
  return (
    <div className="station-message-actions" role="group" aria-label="message actions">
      <button
        type="button"
        aria-label="reply to message"
        title="reply"
        disabled={!canReply}
        onClick={reply}
      >
        <StationIcon name="reply" />
      </button>
      <button
        type="button"
        aria-label="react to message"
        title="react"
        aria-haspopup="dialog"
        disabled={!enabled}
        onClick={() => {
          setPicking(true);
        }}
      >
        <StationIcon name="smile" />
      </button>
      {message.direction === 'inbound' && (
        <button
          type="button"
          aria-label="send signal acknowledgement"
          title={report ? 'send signal acknowledgement' : 'no reception evidence for this message'}
          disabled={!enabled || !report}
          onClick={() => {
            if (report) ack(report);
          }}
        >
          <StationIcon name="signal" />
        </button>
      )}
      <button
        type="button"
        aria-label="copy message"
        title="copy message"
        onClick={() => {
          copy(message.text);
        }}
      >
        <StationIcon name="copy" />
      </button>
      <button type="button" aria-label="message details" title="message details" onClick={details}>
        <StationIcon name="tools" />
      </button>
      {picking &&
        createPortal(
          <ReactionPicker
            close={() => {
              setPicking(false);
            }}
            onPick={(glyph) => {
              setPicking(false);
              react(glyph);
            }}
          />,
          document.body,
        )}
    </div>
  );
}
