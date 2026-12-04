import { expect, type Page } from '@playwright/test';

import {
  encodeData,
  envelopeText,
  parseEnvelope,
  parseFetch,
} from '../../src/shared/meshcordMedia/wire';
import type { startMeshcoreRadio } from './meshcore-radio';

/** An encoded silence frame traverses the companion, station, IPC and actual Codec2 worker. */
export async function verifyStationMedia(
  station: Page,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
) {
  radio.setMediaRoute(true);
  await station.getByRole('button', { name: 'chat', exact: true }).click();
  await station.getByRole('button', { name: 'Alpha', exact: true }).click();
  const sid = 103;
  radio.receiveChannel(
    1,
    'Lookout: ' +
      envelopeText({ kind: 'voice', sid, mode: 0, packets: 1, measure: 1, caption: '' }),
    Math.floor(Date.now() / 1000),
  );
  radio.receiveChannel(
    1,
    'Lookout: ' +
      envelopeText({
        kind: 'voice',
        sid: 104,
        mode: 0,
        packets: 1,
        measure: 2,
        caption: 'another clip',
      }),
    Math.floor(Date.now() / 1000),
  );
  await expect(station.getByRole('button', { name: /another clip/ })).toBeVisible();
  await station.getByRole('button', { name: 'voice clip · 1 s' }).click();
  const panel = station.getByRole('region', { name: 'mediamesh attachments' });
  await expect(panel.getByRole('button', { name: 'fetch', exact: true })).toHaveCount(1);
  await panel.getByRole('button', { name: 'fetch', exact: true }).click();
  await expect
    .poll(() => radio.mediaSends.some((f) => parseFetch(f.bytes)?.sid === sid))
    .toBe(true);
  radio.receiveMedia(1, encodeData(sid, 0, Buffer.alloc(4)));
  await panel.getByRole('button', { name: 'open', exact: true }).click();
  await expect(panel.locator('audio')).toHaveAttribute('src', /^blob:/);
  await expect
    .poll(() => panel.locator('audio').evaluate((el) => (el as HTMLAudioElement).readyState))
    .toBeGreaterThan(0);
  await panel.getByRole('button', { name: 'close preview' }).click();
  const png = await station.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#346a53';
    ctx.fillRect(0, 0, 96, 64);
    ctx.fillStyle = '#dab476';
    ctx.fillRect(12, 8, 32, 40);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await panel.locator('input[type=file]').setInputFiles({
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  });
  await expect
    .poll(() => radio.channelSends.some((s) => parseEnvelope(s.text)?.kind === 'photo'))
    .toBe(true);
  await station.getByRole('button', { name: /^photo · \d+ packets$/ }).click();
  await panel.getByRole('button', { name: 'open', exact: true }).click();
  const image = panel.getByRole('img', { name: 'mesh photo' });
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
}
