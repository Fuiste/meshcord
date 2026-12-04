import { useState } from 'react';

import { BOARD_FRAME_BYTES, boardPostBytes, validateBoardPost } from '../../shared/cc1BoardWire';
import type { BoardSection } from '../../shared/stationBoardDesktop';
import type { RunCommand } from './StationWorkspace';

export function BoardEditor({
  profile,
  radio,
  host,
  section,
  entry,
  run,
  disabled,
  close,
}: {
  profile: string;
  radio: string;
  host: string;
  section: BoardSection;
  entry?: string;
  run: RunCommand;
  disabled: boolean;
  close: () => void;
}) {
  const key = ['meshcord.station.board.draft', profile, radio, host, section, entry ?? 'new'].join(
    '.',
  );
  const [subject, setSubject] = useState(() => localStorage.getItem(key + '.subject') ?? '');
  const [body, setBody] = useState(() => localStorage.getItem(key + '.body') ?? '');
  const title = entry ? null : subject;
  const invalid = validateBoardPost(section, title, body, entry);
  return (
    <form
      className="board-editor"
      onSubmit={async (e) => {
        e.preventDefault();
        if (disabled || invalid) return;
        const result = await run(
          entry
            ? { kind: 'board.reply', radio_id: radio, host_key: host, entry, body: body.trim() }
            : {
                kind: 'board.create',
                radio_id: radio,
                host_key: host,
                section,
                subject: subject.trim(),
                body: body.trim(),
              },
        );
        if (result) {
          localStorage.removeItem(key + '.subject');
          localStorage.removeItem(key + '.body');
          close();
        }
      }}
    >
      <h3>
        {entry
          ? 'reply to discussion'
          : 'new ' + (section === 'discussion' ? 'discussion' : 'bulletin')}
      </h3>
      {!entry && (
        <label>
          subject
          <input
            value={subject}
            required
            maxLength={128}
            onChange={(e) => {
              setSubject(e.target.value);
              localStorage.setItem(key + '.subject', e.target.value);
            }}
          />
        </label>
      )}
      <label>
        post text
        <textarea
          required
          rows={3}
          maxLength={150}
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
            localStorage.setItem(key + '.body', e.target.value);
          }}
        />
      </label>
      <p>
        {boardPostBytes(section, title, body, entry)} / {BOARD_FRAME_BYTES} wire bytes
        {invalid && body ? ' · ' + invalid : ''}
      </p>
      <div>
        <button type="button" onClick={close}>
          close draft
        </button>
        <button className="station-primary" disabled={disabled || !!invalid}>
          {entry ? 'send reply' : 'send post'}
        </button>
      </div>
    </form>
  );
}
