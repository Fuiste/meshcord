import path from 'node:path';

import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

import type * as Codecs from '../src/renderer/lib/meshcordMedia/codecs';
import { launchApp, repoRoot, teardownApp } from './electronApp';

test('offline renderer encodes and opens voice and photos', async () => {
  const launched = await launchApp();
  try {
    const bundle = await build({
      entryPoints: [path.join(repoRoot, 'src/renderer/lib/meshcordMedia/codecs.ts')],
      bundle: true,
      write: false,
      format: 'iife',
      globalName: 'MeshcordCodecs',
    });
    await launched.page.evaluate(
      bundle.outputFiles[0].text + '\nglobalThis.MeshcordCodecs = MeshcordCodecs;',
    );
    const result = await launched.page.evaluate(async () => {
      const qa = (globalThis as typeof globalThis & { MeshcordCodecs: typeof Codecs })
        .MeshcordCodecs;
      const pcm = new Int16Array(24000);
      for (let i = 0; i < pcm.length; i++)
        pcm[i] = Math.round(10000 * Math.sin((2 * Math.PI * i * 400) / 8000));
      const encoded = await qa.codec2('encode', 1, new Uint8Array(pcm.buffer));
      const wav = await qa.openMedia(
        { kind: 'voice', sid: 1, mode: 1, packets: 3, measure: 3, caption: '' },
        encoded,
      );
      const recorded = await qa.prepareVoice(new File([wav], 'voice.wav', { type: 'audio/wav' }));
      const canvas = new OffscreenCanvas(96, 64),
        ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ce7049';
      ctx.fillRect(0, 0, 96, 64);
      ctx.fillStyle = '#24945a';
      ctx.fillRect(24, 8, 32, 40);
      const source = await canvas.convertToBlob();
      const photo = await qa.preparePhoto(new File([source], 'photo.png', { type: 'image/png' }));
      const png = await qa.openMedia(
        { kind: 'photo', sid: 2, mode: 40, packets: 1, measure: 150, caption: '' },
        photo.body,
      );
      const image = await createImageBitmap(png);
      const dimensions = [image.width, image.height];
      image.close();
      return {
        voice: encoded.length,
        wav: wav.size,
        recorded: recorded.body.length,
        photo: photo.body.length,
        dimensions,
      };
    });
    expect(result.voice).toBe(450);
    expect(result.recorded).toBe(450);
    expect(result.wav).toBe(48044);
    expect(result.photo).toBeGreaterThan(4);
    expect(result.photo).toBeLessThanOrEqual(5500);
    expect(result.dimensions[0]).toBeGreaterThan(result.dimensions[1]);
  } finally {
    await teardownApp(launched);
  }
});
