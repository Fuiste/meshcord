import './chatChannelDialog.css';

import { useEffect, useRef, useState } from 'react';

import type { RadioSettings } from '../../shared/stationSettings';
import { ChannelChangeFields, readChannelChange } from './ChannelChangeFields';
import { type ChatChannelTarget, writableChannelSlot } from './chatChannelSlot';
import { describeFailure, type RunCommand } from './StationWorkspace';

export function ChatChannelDialog({
  target,
  read,
  run,
  connected,
  busy,
  error,
  close,
}: {
  target: ChatChannelTarget;
  read: (radio: string) => Promise<RadioSettings>;
  run: RunCommand;
  connected: boolean;
  busy: boolean;
  error: string;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState<RadioSettings>();
  const [readError, setReadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [action, setAction] = useState<'hashtag' | 'private'>('hashtag');
  const remove = target.remove;
  const slot = settings && writableChannelSlot(settings, target);
  const dismiss = () => {
    dialog.current?.close();
    close();
  };
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  useEffect(() => {
    if (!connected) return;
    let current = true;
    void read(target.radio).then(
      (result) => {
        if (current) setSettings(result);
      },
      (cause: unknown) => {
        if (current) setReadError(describeFailure(cause));
      },
    );
    return () => {
      current = false;
    };
  }, [read, target.radio, connected, attempt]);
  const refresh = () => {
    setSettings(undefined);
    setReadError('');
    setAttempt((value) => value + 1);
  };
  const title = remove ? 'remove channel' : 'add channel';
  return (
    <dialog
      ref={dialog}
      className="station-channel-dialog"
      aria-labelledby="chat-channel-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) dismiss();
      }}
    >
      <h2 id="chat-channel-title">{title}</h2>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (!slot || !connected || busy) return;
          const change = readChannelChange(remove ? 'remove' : action, event.currentTarget);
          if (
            await run({
              kind: 'channel.configure',
              radio_id: target.radio,
              slot: slot.slot,
              expected_slot: slot.revision,
              change,
            })
          )
            dismiss();
        }}
      >
        <p>
          {remove ? (
            <>
              remove <strong>{remove.name}</strong> from <strong>{target.radioName}</strong>? the
              conversation and its messages will stay in chat as read-only history.
            </>
          ) : (
            <>
              join a channel on <strong>{target.radioName}</strong>.
            </>
          )}
        </p>
        {!connected ? (
          <p role="status">connect this radio to manage its channels.</p>
        ) : readError ? (
          <p role="alert">{readError}</p>
        ) : !settings ? (
          <p role="status">reading channel slots…</p>
        ) : !slot ? (
          <p role="status">
            {remove
              ? 'this slot no longer matches the open channel.'
              : 'all writable channel slots are in use.'}
          </p>
        ) : (
          !remove && (
            <>
              <label>
                channel type
                <select
                  value={action}
                  disabled={busy}
                  onChange={(e) => {
                    setAction(e.target.value === 'private' ? 'private' : 'hashtag');
                  }}
                >
                  <option value="hashtag">hashtag</option>
                  <option value="private">private channel</option>
                </select>
              </label>
              <ChannelChangeFields key={action} action={action} />
            </>
          )
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" disabled={busy} onClick={dismiss}>
            cancel
          </button>
          {connected && (readError || error || (settings && !slot)) && (
            <button type="button" disabled={busy} onClick={refresh}>
              refresh slots
            </button>
          )}
          {slot && connected && (
            <button
              className={remove ? 'station-channel-remove' : 'station-primary'}
              type="submit"
              disabled={busy}
            >
              {title}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}
