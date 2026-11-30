import { Effect } from 'effect';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import {
  type Envelope,
  envelopeText,
  packetCapacity,
  parseEnvelope,
} from '@/shared/meshcordMedia/wire';

import {
  assemble,
  DEFAULT_SERVE_DAYS,
  discardUnsubmittedMedia,
  loadMedia,
  onMediaChange,
  registerMedia,
  type StoredMedia,
} from './cache';
import { openMedia, preparePhoto, prepareVoice } from './codecs';
import { getMediaCapability, refreshMediaCapability, subscribeMediaCapability } from './route';
import { checkedRadio, fetchMedia, mediaAddress, mediaRadioScope } from './session';

const displayError = (e: unknown) => (e instanceof Error ? e.message : 'media operation failed');
interface Context {
  identity: string;
  channel: number;
  channelKey?: string;
}
type BubbleProps = Context & { text: string; author: string; own: boolean };
export function MediaBubble(props: BubbleProps) {
  useSyncExternalStore(subscribeMediaCapability, getMediaCapability);
  return <MediaBubbleContent key={mediaRadioScope(props.identity)} {...props} />;
}
function MediaBubbleContent({ identity, channel, channelKey, text, author, own }: BubbleProps) {
  const e = useMemo(() => parseEnvelope(text), [text]);
  const titleId = useId();
  const capability = useSyncExternalStore(subscribeMediaCapability, getMediaCapability);
  const transferable = capability.state === 'ready' && capability.identity === identity;
  const address = useMemo(
    () => (e ? mediaAddress(identity, channel, e.sid, channelKey) : undefined),
    [identity, channel, channelKey, e],
  );
  const [record, setRecord] = useState<StoredMedia>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [uri, setUri] = useState(''),
    [pulling, setPulling] = useState(false),
    [generation, setGeneration] = useState(0);
  const objectUrl = useRef(''),
    action = useRef<AbortController | null>(null),
    life = useRef(0);
  useEffect(() => {
    const lifecycle = life;
    const ticket = ++lifecycle.current;

    if (!e || !address) return;
    let disposed = false;
    async function refresh() {
      if (!address) return;
      const next = await loadMedia(address);
      if (
        next &&
        ((!own && (next.outbound || next.author !== author)) ||
          next.envelope.mode !== e?.mode ||
          next.envelope.packets !== e.packets ||
          next.envelope.measure !== e.measure)
      ) {
        throw new Error('ambiguous media session');
      }
      if (!disposed) setRecord(next);
    }
    const report = (ex: unknown) => {
      if (!disposed) setError(displayError(ex));
    };
    const off = onMediaChange(() => {
      void refresh().catch(report);
    });
    void refresh().catch(report);
    return () => {
      disposed = true;
      action.current?.abort();
      off();
      if (lifecycle.current === ticket) lifecycle.current++;
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
      objectUrl.current = '';
    };
  }, [e, address, own, author]);
  const received = record?.parts.filter(Boolean).length ?? 0;
  useEffect(() => {
    if (!pulling || !address || !e || received === e.packets) return;
    let stopped = false;
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        void Effect.runPromise(fetchMedia(address, channel), { signal: controller.signal })
          .then(() => {
            if (!stopped) {
              setPulling(false);
              setError(
                'transfer paused after waiting for packets. resume to request missing parts.',
              );
            }
          })
          .catch((ex: unknown) => {
            if (!stopped) {
              setError(displayError(ex));
              setPulling(false);
            }
          });
      },
      Math.max(12000, (e.packets - received) * 1400),
    );
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [pulling, address, e, channel, received, generation]);
  if (!e) return null;
  const ready = !!record && received === e.packets;
  async function act() {
    if (!address || !e || busy) return;
    const ticket = life.current;
    const controller = new AbortController();
    action.current = controller;
    setBusy(true);
    setError('');
    try {
      if (ready) {
        const bytes = assemble(record);
        if (!bytes) throw new Error('media incomplete');
        const blob = await openMedia(e, bytes);
        if (life.current !== ticket) return;
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
        if (e.kind === 'photo') {
          const reader = new FileReader();
          reader.onload = () => {
            if (life.current === ticket && typeof reader.result === 'string') setUri(reader.result);
          };
          reader.onerror = () => {
            if (life.current === ticket) setError('could not display this photo');
          };
          reader.readAsDataURL(blob);
        } else {
          objectUrl.current = URL.createObjectURL(blob);
          setUri(objectUrl.current);
        }
      } else {
        if (!record) throw new Error('this radio has no matching media announcement');
        await Effect.runPromise(fetchMedia(address, channel), { signal: controller.signal });
        if (life.current === ticket) {
          setPulling(true);
          setGeneration((n) => n + 1);
        }
      }
    } catch (ex) {
      // catch-no-log-ok the active attachment displays the failure in its status region.
      if (life.current === ticket) setError(displayError(ex));
    } finally {
      if (life.current === ticket) setBusy(false);
    }
  }
  return (
    <div className="flex flex-col items-start gap-1 whitespace-normal" aria-labelledby={titleId}>
      <strong id={titleId}>
        {e.kind === 'photo' ? 'mesh photo' : 'voice clip'}
        {e.kind === 'voice' ? ' · ' + String(e.measure) + ' s' : ''}
      </strong>
      {e.caption && <span>{e.caption}</span>}
      <small>
        {ready
          ? 'saved locally'
          : received
            ? String(received) + ' / ' + String(e.packets) + ' packets'
            : 'announced'}
      </small>
      {uri ? (
        e.kind === 'photo' ? (
          <img src={uri} alt={e.caption || 'mesh photo'} className="max-h-64 max-w-full rounded" />
        ) : (
          // eslint-disable-next-line jsx-a11y/media-has-caption -- radio voice messages carry no caption track.
          <audio controls src={uri} aria-labelledby={titleId} />
        )
      ) : pulling && !ready ? (
        <button
          type="button"
          className="text-brand-green"
          onClick={() => {
            setPulling(false);
          }}
        >
          pause requests
        </button>
      ) : (
        <button
          type="button"
          className="text-brand-green"
          disabled={!address || busy || !record || (!ready && !transferable)}
          onClick={() => void act()}
        >
          {busy ? 'working…' : ready ? 'open' : received ? 'resume fetch' : 'fetch over radio2'}
        </button>
      )}
      {error && <small role="status">{error}</small>}
      {!ready && !transferable && <small>{capability.detail}</small>}
    </div>
  );
}

export function MediaComposer({
  identity,
  channel,
  channelKey,
  announce,
}: Context & { announce: (text: string) => Promise<string | undefined> }) {
  const capability = useSyncExternalStore(subscribeMediaCapability, getMediaCapability);
  const scope = mediaRadioScope(identity);
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState(''),
    [recording, setRecording] = useState(false),
    [serveDays, setServeDays] = useState(DEFAULT_SERVE_DAYS);
  const input = useRef<HTMLInputElement>(null),
    kind = useRef<'photo' | 'voice'>('photo');
  const recorder = useRef<MediaRecorder | null>(null),
    stream = useRef<MediaStream | null>(null),
    ticket = useRef(0);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearRecording = () => {
    if (timeout.current) clearTimeout(timeout.current);
    timeout.current = null;
    stream.current?.getTracks().forEach((t) => {
      t.stop();
    });
    stream.current = null;
    recorder.current = null;
  };
  useEffect(() => {
    const lifecycle = ticket;
    lifecycle.current++;
    return () => {
      lifecycle.current++;
      if (recorder.current?.state === 'recording') recorder.current.stop();
      clearRecording();
    };
  }, [identity, channel, channelKey, scope]);
  async function send(file: File, format: 'photo' | 'voice', generationId = ticket.current) {
    if (generationId !== ticket.current) return;
    setBusy(true);
    setStatus('checking mediamesh route…');
    try {
      const sid = crypto.getRandomValues(new Uint32Array(1))[0],
        address = mediaAddress(identity, channel, sid, channelKey);
      if (!address) throw new Error('channel identity unavailable');
      await Effect.runPromise(checkedRadio(address, channel));
      if (generationId !== ticket.current) return;
      setStatus('preparing ' + format + '…');
      const prepared = format === 'photo' ? await preparePhoto(file) : await prepareVoice(file);
      if (generationId !== ticket.current) return;
      const env: Envelope = {
        sid,
        kind: format,
        mode: prepared.mode,
        measure: prepared.measure,
        packets: Math.ceil(prepared.body.length / packetCapacity(prepared.mode)),
        caption: '',
      };
      await Effect.runPromise(checkedRadio(address, channel));
      if (generationId !== ticket.current) return;
      await registerMedia(address, env, 'self', prepared.body, serveDays);
      try {
        if (generationId !== ticket.current || !(await announce(envelopeText(env))))
          throw new Error('media announcement was not submitted');
      } catch (cause) {
        await discardUnsubmittedMedia(address);
        throw cause;
      }
      if (generationId === ticket.current) setStatus('announcement submitted · available to fetch');
    } catch (ex) {
      // catch-no-log-ok the active composer displays the submission failure.
      if (generationId === ticket.current) setStatus(displayError(ex));
    } finally {
      if (generationId === ticket.current) setBusy(false);
    }
  }
  function choose(format: 'photo' | 'voice') {
    if (!input.current) return;
    kind.current = format;
    input.current.accept = format === 'photo' ? 'image/*' : 'audio/*';
    input.current.click();
  }
  async function record() {
    if (recording) {
      recorder.current?.stop();
      return;
    }
    const generationId = ticket.current;
    setBusy(true);
    try {
      const permission = await window.electronAPI.media.ensureMicrophoneAccess();
      if (ticket.current !== generationId) return;
      if (!permission.granted) throw new Error('enable microphone access to record a voice clip');
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (ticket.current !== generationId) {
        mic.getTracks().forEach((t) => {
          t.stop();
        });
        return;
      }
      stream.current = mic;
      const rec = new MediaRecorder(mic);
      recorder.current = rec;
      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => {
        if (ev.data.size) chunks.push(ev.data);
      };
      rec.onstop = () => {
        if (ticket.current !== generationId) return;
        clearRecording();
        setRecording(false);
        void send(new File(chunks, 'clip', { type: rec.mimeType }), 'voice', generationId);
      };
      rec.start();
      setRecording(true);
      setBusy(false);
      setStatus('recording · up to 19 seconds');
      timeout.current = setTimeout(() => {
        if (rec.state === 'recording') rec.stop();
      }, 19000);
    } catch (ex) {
      // catch-no-log-ok the recording control reports microphone failures after stopping its tracks.
      if (generationId === ticket.current) {
        clearRecording();
        setBusy(false);
        setStatus(displayError(ex));
      }
    }
  }
  if (capability.identity !== identity || capability.state !== 'ready') {
    return (
      <div className="flex shrink-0 items-center gap-2 text-xs">
        <span>mediamesh · {capability.detail}</span>
        {capability.state === 'unavailable' && (
          <button type="button" className="text-brand-green" onClick={refreshMediaCapability}>
            check radio2
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2 text-xs">
      <span>mediamesh</span>
      {channel < 0 && <small>direct media uses unencrypted radio2 packets</small>}
      <label>
        serve for{' '}
        <select
          value={serveDays}
          disabled={busy || recording}
          onChange={(event) => {
            setServeDays(Number(event.target.value));
          }}
        >
          <option value={1}>1 day</option>
          <option value={7}>7 days</option>
          <option value={30}>30 days</option>
        </select>
      </label>
      <button
        type="button"
        className="text-brand-green"
        disabled={busy || recording}
        onClick={() => {
          choose('photo');
        }}
      >
        photo
      </button>
      <button
        type="button"
        className="text-brand-green"
        disabled={busy || recording}
        onClick={() => {
          choose('voice');
        }}
      >
        audio file
      </button>
      <button
        type="button"
        className="text-brand-green"
        disabled={busy}
        onClick={() => void record()}
      >
        {recording ? 'stop and send' : 'record voice'}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void send(file, kind.current);
        }}
      />
      {status && <small role="status">{status}</small>}
    </div>
  );
}
