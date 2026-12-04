import { useEffect, useRef, useState } from 'react';

interface Props {
  disabled: boolean;
  onClip: (file: File) => Promise<void>;
  onError: (cause: unknown) => void;
}
export function StationVoiceCapture({ disabled, onClip, onError }: Props) {
  const [state, setState] = useState<'idle' | 'opening' | 'recording'>('idle');
  const capture = useRef<
    | { stream: MediaStream; recorder: MediaRecorder; timer: ReturnType<typeof setTimeout> }
    | undefined
  >(undefined);
  const live = useRef(false);
  const generation = useRef(0);
  function cancel() {
    generation.current++;
    const recording = capture.current;
    if (!recording) return;
    clearTimeout(recording.timer);
    recording.recorder.onstop = null;
    if (recording.recorder.state !== 'inactive') recording.recorder.stop();
    for (const track of recording.stream.getTracks()) track.stop();
    capture.current = undefined;
  }
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      cancel();
    };
  }, []);
  async function toggle() {
    if (capture.current) {
      capture.current.recorder.stop();
      return;
    }
    const recordingGeneration = ++generation.current;
    setState('opening');
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!live.current || recordingGeneration !== generation.current) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      const recorder = new MediaRecorder(stream);
      const parts: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) parts.push(event.data);
      };
      recorder.onstop = () => {
        const recording = capture.current;
        if (!recording) return;
        clearTimeout(recording.timer);
        for (const track of recording.stream.getTracks()) track.stop();
        capture.current = undefined;
        if (!live.current) return;
        setState('idle');
        void onClip(
          new File(parts, 'voice-clip.webm', { type: recorder.mimeType || 'audio/webm' }),
        ).catch(onError);
      };
      recorder.start();
      const timer = setTimeout(() => {
        if (recorder.state !== 'inactive') recorder.stop();
      }, 19000);
      capture.current = { stream, recorder, timer };
      setState('recording');
    } catch (cause) {
      // catch-no-log-ok The conversation displays denied microphone access or recorder errors.
      for (const track of stream?.getTracks() ?? []) track.stop();
      if (live.current && generation.current === recordingGeneration) {
        setState('idle');
        onError(cause);
      }
    }
  }
  return (
    <button
      type="button"
      disabled={state === 'opening' || (state === 'idle' && disabled)}
      onClick={() => {
        void toggle();
      }}
    >
      {state === 'recording'
        ? 'stop and send'
        : state === 'opening'
          ? 'opening microphone…'
          : 'record voice'}
    </button>
  );
}
