import { useEffect, useRef, useState } from 'react';

import { MEDIA_IDLE_TIMEOUT_MS, type MediaArtifact } from '../../shared/meshcordMedia/station';
import type { Envelope } from '../../shared/meshcordMedia/wire';
import type { StationDesktopApi } from '../../shared/stationDesktop';
import { StationIcon } from './StationIcon';

export async function readAttachment(api: StationDesktopApi, profile: string, id: string) {
  const { artifact, body_base64 } = await api.mediaContent(profile, id);
  const { openMedia } = await import('../lib/meshcordMedia/codecs');
  const bytes = Uint8Array.from(atob(body_base64), (ch) => ch.charCodeAt(0));
  return openMedia({ ...artifact, kind: artifact.media_kind }, bytes);
}

/** Decode local contents only near the viewport. Scrolling away releases the decoded image. */
function SavedPhoto({
  api,
  profile,
  item,
}: {
  api: StationDesktopApi;
  profile: string;
  item: MediaArtifact;
}) {
  const container = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const id = item.artifact_id;
  useEffect(() => {
    if (!container.current) return;
    let generation = 0,
      objectUrl = '',
      visible = false;
    const release = () => {
      generation++;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = '';
    };
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting === visible || dialog.current?.open) return;
        visible = entry.isIntersecting;
        release();
        setUrl('');
        setError('');
        if (!visible) return;
        const current = generation;
        void readAttachment(api, profile, id).then(
          (blob) => {
            if (generation === current) {
              objectUrl = URL.createObjectURL(blob);
              setUrl(objectUrl);
            }
          },
          (cause: unknown) => {
            if (generation === current)
              setError(cause instanceof Error ? cause.message : 'photo could not be decoded');
          },
        );
      },
      { rootMargin: '240px' },
    );
    observer.observe(container.current);
    return () => {
      observer.disconnect();
      release();
    };
  }, [api, profile, id, attempt]);
  return (
    <div ref={container} className="station-saved-photo">
      {url ? (
        <button
          type="button"
          className="station-photo-preview"
          aria-label="enlarge photo"
          onClick={() => dialog.current?.showModal()}
        >
          <img src={url} alt={item.caption || 'mesh photo'} />
        </button>
      ) : (
        <span className="station-photo-placeholder" style={{ aspectRatio: item.measure / 100 }}>
          {error ? (
            <button
              type="button"
              onClick={() => {
                setAttempt((n) => n + 1);
              }}
            >
              retry preview
            </button>
          ) : (
            <StationIcon name="photo" />
          )}
        </span>
      )}
      {error && <small role="status">{error} · original packets saved</small>}
      <dialog ref={dialog} className="station-photo-viewer" aria-label="full size mesh photo">
        {url && <img src={url} alt={item.caption || 'mesh photo'} />}
        <form method="dialog">
          <button type="submit">close photo</button>
        </form>
      </dialog>
    </div>
  );
}

const labels: Record<MediaArtifact['status'], string> = {
  available: 'saved on this device',
  announced: 'photo offered',
  requesting: 'sending request',
  waiting: 'waiting for a reply',
  fetching: 'receiving photo',
  no_reply: 'no reply received',
  paused: 'transfer paused',
  failed: 'request failed',
  ambiguous: 'conflicting photo data',
};

export function StationPhoto({
  api,
  profile,
  offer,
  item,
  active,
  connected,
  direct,
}: {
  api: StationDesktopApi;
  profile: string;
  offer: Envelope;
  item?: MediaArtifact;
  active: boolean;
  connected: boolean;
  direct: boolean;
}) {
  const [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [expiredAt, setExpiredAt] = useState<number>();
  const waiting =
    item?.status === 'requesting' || item?.status === 'waiting' || item?.status === 'fetching';
  const deadline =
    waiting && item.last_activity_at != null
      ? item.last_activity_at + MEDIA_IDLE_TIMEOUT_MS
      : undefined;
  useEffect(() => {
    if (deadline === undefined) return;
    const timer = setTimeout(
      () => {
        setExpiredAt(deadline);
      },
      Math.max(0, deadline - Date.now()),
    );
    return () => {
      clearTimeout(timer);
    };
  }, [deadline]);
  let status = item?.status;
  if (deadline !== undefined && deadline === expiredAt)
    status = item?.received || item?.status === 'requesting' ? 'paused' : 'no_reply';
  const complete = status === 'available';
  const actionable =
    item &&
    active &&
    status !== 'ambiguous' &&
    !complete &&
    status !== 'requesting' &&
    status !== 'waiting' &&
    status !== 'fetching';
  async function fetchPhoto() {
    if (!item || !actionable || !connected || busy) return;
    if (direct && !confirm) {
      setConfirm(true);
      return;
    }
    setConfirm(false);
    setError('');
    setBusy(true);
    try {
      await api.command(profile, {
        kind: 'media.fetch',
        command_id: crypto.randomUUID(),
        radio_id: item.radio_id,
        artifact_id: item.artifact_id,
        allow_cleartext: direct && confirm,
      });
    } catch (cause) {
      // catch-no-log-ok the transfer error is displayed alongside the original offer.
      setError(cause instanceof Error ? cause.message : 'photo request failed');
    } finally {
      setBusy(false);
    }
  }
  const description = !item
    ? 'attachment unavailable'
    : complete
      ? labels.available
      : !active
        ? 'archived offer'
        : labels[status!];
  return (
    <figure className="station-inline-photo" aria-label="mesh photo attachment">
      {item && complete && (
        <SavedPhoto key={item.artifact_id} api={api} profile={profile} item={item} />
      )}
      <figcaption>
        <div className="station-photo-heading">
          <strong>
            <StationIcon name="photo" />
            mesh photo
          </strong>
          <small>
            {item?.received ?? 0}/{offer.packets} packets
          </small>
        </div>
        {item && !complete && item.received > 0 && (
          <progress aria-label="photo packets received" value={item.received} max={offer.packets} />
        )}
        <div className="station-photo-state">
          <span role="status">{description}</span>
          {actionable && (
            <button type="button" disabled={busy || !connected} onClick={() => void fetchPhoto()}>
              {confirm
                ? 'download unencrypted'
                : item.received
                  ? 'resume'
                  : status === 'announced'
                    ? 'download photo'
                    : 'retry'}
            </button>
          )}
        </div>
        {confirm && (
          <small>
            direct photo packets travel unencrypted.{' '}
            <button
              type="button"
              onClick={() => {
                setConfirm(false);
              }}
            >
              cancel
            </button>
          </small>
        )}
        {error && <small role="alert">{error}</small>}
      </figcaption>
    </figure>
  );
}
