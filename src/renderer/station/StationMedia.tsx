import './stationMedia.css';

import { useEffect, useRef, useState } from 'react';

import type { MediaArtifact } from '../../shared/meshcordMedia/station';
import type { StationDesktopApi } from '../../shared/stationDesktop';
import { readAttachment } from './StationPhoto';
import { StationVoiceCapture } from './StationVoiceCapture';

interface Props {
  api: StationDesktopApi;
  profile: string;
  conversationId: string;
  radioId: string;
  direct: boolean;
  active: boolean;
  canPublish: boolean;
  cursor: string;
  selection: 'all' | number | null;
  select: (selection: 'all' | number | null) => void;
}

/** The station keeps the encoded attachment. Decoding and preview object URLs belong to this window. */
export function StationMedia({
  api,
  profile,
  conversationId,
  radioId,
  direct,
  active,
  canPublish,
  cursor,
  selection,
  select,
}: Props) {
  const open = selection !== null;
  const [allow, setAllow] = useState(false),
    [days, setDays] = useState(7);
  const [artifacts, setArtifacts] = useState<readonly MediaArtifact[]>([]),
    [next, setNext] = useState<string | null>(null);
  const [after, setAfter] = useState<string>();
  const [automatic, setAutomatic] = useState<boolean>();
  const [pendingPolicy, setPendingPolicy] = useState<boolean>();
  const policyWrite = useRef(0);
  const [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false),
    [ready, setReady] = useState(false);
  const [preview, setPreview] = useState<
    { url: string; kind: 'photo' | 'voice'; caption: string } | undefined
  >();
  const input = useRef<HTMLInputElement>(null),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );
  const error = (cause: unknown) => {
    if (alive.current) setStatus(cause instanceof Error ? cause.message : 'media operation failed');
  };
  useEffect(() => {
    if (!open) return;
    let subscribed = true;
    const version = policyWrite.current;
    void api
      .mediaList(
        profile,
        conversationId,
        after,
        typeof selection === 'number' ? selection : undefined,
      )
      .then(
        (page) => {
          if (subscribed) {
            setArtifacts(page.artifacts);
            setNext(page.next);
            if (policyWrite.current === version) setAutomatic(page.auto_download);
          }
        },
        (cause: unknown) => {
          if (subscribed) error(cause);
        },
      );
    return () => {
      subscribed = false;
    };
  }, [api, profile, conversationId, cursor, open, selection, after]);
  useEffect(() => {
    if (!open) return;
    let current = true;
    void api.mediaRoute(profile, radioId).then(
      (route) => {
        if (current) setReady(route.ready);
      },
      () => {
        if (current) setReady(false);
      },
    );
    return () => {
      current = false;
    };
  }, [api, profile, radioId, open]);
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setStatus('');
    try {
      await work();
    } catch (cause) {
      // catch-no-log-ok The attachment panel presents the operation error to the user.
      error(cause);
    } finally {
      if (alive.current) setBusy(false);
    }
  }
  const check = () =>
    run(async () => {
      const route = await api.mediaRoute(profile, radioId);
      if (alive.current) {
        setReady(route.ready);
        setStatus(
          route.ready
            ? 'radio2 verified'
            : 'media needs a transmit-capable radio2 with cross-radio forwarding off',
        );
      }
    });
  async function send(file: File) {
    if (!canPublish) return;
    await run(async () => {
      const codec = await import('../lib/meshcordMedia/codecs');
      if (!alive.current) return;
      if (!file.type.startsWith('image/') && !file.type.startsWith('audio/'))
        throw new Error('choose an image or audio file');
      const encoded = file.type.startsWith('image/')
        ? await codec.preparePhoto(file)
        : await codec.prepareVoice(file);
      if (!alive.current) return;
      await api.command(profile, {
        kind: 'media.publish',
        command_id: crypto.randomUUID(),
        radio_id: radioId,
        conversation_id: conversationId,
        media_kind: encoded.kind,
        mode: encoded.mode,
        measure: encoded.measure,
        caption: '',
        body_base64: btoa(String.fromCharCode(...encoded.body)),
        serve_days: days,
        allow_cleartext: direct && allow,
      });
      if (alive.current) setStatus('announcement queued');
    });
  }
  async function show(item: MediaArtifact) {
    await run(async () => {
      const blob = await readAttachment(api, profile, item.artifact_id);
      if (alive.current)
        setPreview({
          url: URL.createObjectURL(blob),
          kind: item.media_kind,
          caption: item.caption,
        });
    });
  }
  const permitted = !direct || allow;
  return (
    <section className="station-media" aria-label="mediamesh attachments">
      {open && (
        <div className="station-media-body">
          <header className="station-drawer-head">
            <h2>attachments</h2>
            <button
              type="button"
              aria-label="close attachments"
              onClick={() => {
                select(null);
              }}
            >
              close
            </button>
          </header>
          {typeof selection === 'number' && (
            <button
              type="button"
              onClick={() => {
                select('all');
              }}
            >
              all attachments
            </button>
          )}
          <div className="station-media-controls">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                void check();
              }}
            >
              check media radio
            </button>
            <button
              type="button"
              disabled={busy || !ready || !permitted || !canPublish}
              onClick={() => input.current?.click()}
            >
              attach photo or voice
            </button>
            <StationVoiceCapture
              key={busy || !ready || !permitted || !canPublish ? 'disabled' : 'enabled'}
              disabled={busy || !ready || !permitted || !canPublish}
              onClip={send}
              onError={error}
            />
            <label>
              serve for{' '}
              <select
                disabled={busy}
                value={days}
                onChange={(e) => {
                  setDays(Number(e.target.value));
                }}
              >
                {[1, 3, 7, 14, 30].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'day' : 'days'}
                  </option>
                ))}
              </select>
            </label>
            <input
              type="file"
              hidden
              ref={input}
              accept="image/*,audio/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void send(file);
              }}
            />
          </div>
          {direct && (
            <label>
              <input
                type="checkbox"
                disabled={busy}
                checked={allow}
                onChange={(e) => {
                  setAllow(e.target.checked);
                }}
              />{' '}
              allow unencrypted radio2 packets for this direct transfer
            </label>
          )}
          {!direct && active && (
            <label className="station-auto-photos">
              <input
                type="checkbox"
                disabled={busy || automatic === undefined}
                checked={pendingPolicy ?? automatic ?? false}
                onChange={(event) => {
                  const enabled = event.currentTarget.checked;
                  setPendingPolicy(enabled);
                  policyWrite.current++;
                  void run(async () => {
                    try {
                      await api.command(profile, {
                        kind: 'media.auto_download',
                        command_id: crypto.randomUUID(),
                        radio_id: radioId,
                        conversation_id: conversationId,
                        enabled,
                      });
                      if (alive.current) setAutomatic(enabled);
                    } finally {
                      policyWrite.current++;
                      if (alive.current) setPendingPolicy(undefined);
                    }
                  });
                }}
              />{' '}
              auto-download new photos in this channel
            </label>
          )}
          {status && <p role="status">{status}</p>}
          {artifacts.length > 0 && (
            <ul>
              {artifacts.map((item) => (
                <li key={item.artifact_id}>
                  <span>
                    {item.caption || item.media_kind}{' '}
                    <small>
                      {item.received}/{item.packets} packets
                    </small>
                  </span>
                  {item.origin === 'self' || item.status === 'available' ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        void show(item);
                      }}
                    >
                      open
                    </button>
                  ) : item.status === 'ambiguous' ? (
                    <small>conflicting offers</small>
                  ) : !active || item.conversation_id !== conversationId ? (
                    <small>archived offer</small>
                  ) : (
                    <button
                      type="button"
                      disabled={busy || !ready || !permitted}
                      onClick={() => {
                        void run(async () => {
                          await api.command(profile, {
                            kind: 'media.fetch',
                            command_id: crypto.randomUUID(),
                            radio_id: radioId,
                            artifact_id: item.artifact_id,
                            allow_cleartext: direct && allow,
                          });
                          if (alive.current) setStatus('missing packets requested');
                        });
                      }}
                    >
                      {item.received ? 'resume' : 'fetch'}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {next && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setAfter(next);
              }}
            >
              older attachments
            </button>
          )}
          {after && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setAfter(undefined);
              }}
            >
              newest attachments
            </button>
          )}
          {preview && (
            <div>
              {preview.kind === 'photo' ? (
                <img src={preview.url} alt={preview.caption || 'mesh photo'} />
              ) : (
                // eslint-disable-next-line jsx-a11y/media-has-caption -- Wire voice clips have no timed-text track.
                <audio controls aria-label="mesh voice clip" src={preview.url} />
              )}
              <button
                type="button"
                onClick={() => {
                  setPreview(undefined);
                }}
              >
                close preview
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
