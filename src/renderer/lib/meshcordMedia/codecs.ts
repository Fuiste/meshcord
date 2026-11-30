import { type Envelope, photoObus } from '@/shared/meshcordMedia/wire';

const MODES = ['700C', '1200', '2400', '1300', '1400', '1600', '3200'];
const MAX_FILE = 16 * 1024 * 1024;
export function codec2(
  operation: 'encode' | 'decode',
  mode: number,
  input: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!MODES[mode] || input.length > 320000)
    return Promise.reject(new Error('invalid codec2 input'));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./meshcord-codec/worker.js', document.baseURI));
    const close = () => {
      worker.terminate();
      clearTimeout(timer);
    };
    const timer = setTimeout(() => {
      close();
      reject(new Error('codec2 timed out'));
    }, 20000);
    worker.onmessage = ({
      data,
    }: {
      data: { output?: Uint8Array<ArrayBuffer>; error?: string };
    }) => {
      close();
      if (data.output instanceof Uint8Array) resolve(data.output);
      else reject(new Error(data.error ?? 'codec2 failed'));
    };
    worker.onerror = () => {
      close();
      reject(new Error('codec2 worker unavailable'));
    };
    worker.postMessage({ operation, mode: MODES[mode], input });
  });
}
function wav(pcm: Uint8Array<ArrayBuffer>): Blob {
  const header = new Uint8Array(44),
    view = new DataView(header.buffer),
    ascii = new TextEncoder();
  const tag = (offset: number, value: string) => {
    header.set(ascii.encode(value), offset);
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, pcm.length, true);
  return new Blob([header, pcm], { type: 'audio/wav' });
}
export async function openMedia(env: Envelope, bytes: Uint8Array<ArrayBuffer>): Promise<Blob> {
  if (env.kind === 'voice') return wav(await codec2('decode', env.mode, bytes));
  const obus = photoObus(bytes);
  if (typeof VideoDecoder === 'undefined') throw new Error('av1 decoding unavailable');
  return new Promise((resolve, reject) => {
    let frameReceived = false;
    const decoder = new VideoDecoder({
      error: reject,
      output(frame) {
        frameReceived = true;
        try {
          if (frame.displayWidth > 2048 || frame.displayHeight > 2048)
            throw new Error('oversized mesh photo');
          const canvas = new OffscreenCanvas(frame.displayWidth, frame.displayHeight);
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('canvas unavailable');
          ctx.drawImage(frame, 0, 0);
          void canvas.convertToBlob({ type: 'image/png' }).then(resolve, reject);
        } catch (e) {
          // catch-no-log-ok the UI receives the decoding failure through the promise.
          reject(e instanceof Error ? e : new Error('av1 decode failed'));
        } finally {
          frame.close();
        }
      },
    });
    try {
      decoder.configure({ codec: 'av01.0.05M.08', hardwareAcceleration: 'prefer-software' });
      decoder.decode(new EncodedVideoChunk({ type: 'key', timestamp: 0, data: obus }));
      void decoder
        .flush()
        .then(() => {
          if (!frameReceived) reject(new Error('empty mesh photo'));
        }, reject)
        .finally(() => {
          if (decoder.state !== 'closed') decoder.close();
        });
    } catch (e) {
      // catch-no-log-ok the UI receives the decoding failure through the promise.
      if (decoder.state !== 'closed') decoder.close();
      reject(e instanceof Error ? e : new Error('av1 decode failed'));
    }
  });
}
export async function prepareVoice(file: File) {
  if (file.size > MAX_FILE) throw new Error('choose an audio file smaller than 16 mib');
  const ctx = new AudioContext();
  let audio: AudioBuffer;
  try {
    audio = await ctx.decodeAudioData(await file.arrayBuffer());
  } finally {
    await ctx.close();
  }
  if (audio.duration <= 0 || audio.duration > 20)
    throw new Error('choose a clip of up to 20 seconds');
  const samples = Math.ceil((audio.duration * 8000) / 320) * 320;
  const offline = new OfflineAudioContext(1, samples, 8000),
    source = offline.createBufferSource();
  source.buffer = audio;
  source.connect(offline.destination);
  source.start();
  const rendered = (await offline.startRendering()).getChannelData(0),
    pcm = new Uint8Array(samples * 2);
  const view = new DataView(pcm.buffer);
  for (let i = 0; i < samples; i++)
    view.setInt16(2 * i, Math.round(Math.max(-1, Math.min(1, rendered[i])) * 32767), true);
  return {
    kind: 'voice' as const,
    mode: 1,
    measure: Math.ceil(audio.duration),
    body: await codec2('encode', 1, pcm),
  };
}
async function av1Still(
  bitmap: ImageBitmap,
  width: number,
  height: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(width, height),
    ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, width, height);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let failure: Error | undefined;
  const encoder = new VideoEncoder({
    error: (e) => {
      failure = e;
    },
    output: (c) => {
      const b = new Uint8Array(c.byteLength);
      c.copyTo(b);
      chunks.push(b);
    },
  });
  const frame = new VideoFrame(canvas, { timestamp: 0 });
  try {
    encoder.configure({
      codec: 'av01.0.05M.08',
      width,
      height,
      bitrate: 70000,
      framerate: 10,
      latencyMode: 'quality',
    });
    encoder.encode(frame, { keyFrame: true });
    await encoder.flush();
    if (failure) throw failure;
    if (chunks.length !== 1) throw new Error('av1 still encoder unavailable');
    return chunks[0];
  } finally {
    frame.close();
    if (encoder.state !== 'closed') encoder.close();
  }
}
export async function preparePhoto(file: File) {
  if (file.size > MAX_FILE) throw new Error('choose a photo smaller than 16 mib');
  if (typeof VideoEncoder === 'undefined') throw new Error('av1 encoding unavailable');
  const bitmap = await createImageBitmap(file, { resizeWidth: 512, resizeQuality: 'high' });
  try {
    for (const edge of [384, 288, 192, 128, 96]) {
      const scale = edge / Math.max(bitmap.width, bitmap.height);
      const width = Math.max(2, 2 * Math.round((bitmap.width * scale) / 2)),
        height = Math.max(2, 2 * Math.round((bitmap.height * scale) / 2));
      const picture = await av1Still(bitmap, width, height);
      // Open TAK's still payload omits the empty AV1 temporal delimiter OBU.
      const obus = picture[0] === 0x12 && picture[1] === 0 ? picture.subarray(2) : picture;
      if (obus.length + 1 > 5500) continue;
      const body = new Uint8Array(1 + obus.length);
      body[0] = 1;
      body.set(obus, 1);
      return {
        kind: 'photo' as const,
        mode: 40,
        measure: Math.max(20, Math.min(600, Math.round((100 * width) / height))),
        body,
      };
    }
    throw new Error('photo exceeds the media size budget');
  } finally {
    bitmap.close();
  }
}
