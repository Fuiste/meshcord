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
      envelopeText({ kind: 'voice', sid: 104, mode: 0, packets: 1, measure: 2, caption: '' }),
    Math.floor(Date.now() / 1000),
  );
  await expect(
    station.getByRole('button', { name: 'voice clip · 2 s', exact: true }),
  ).toBeVisible();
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
  const automatic = panel.getByRole('checkbox', {
    name: 'auto-download new photos in this channel',
  });
  await automatic.check();
  await expect(automatic).toBeChecked();
  const png = await station.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#346a53';
    ctx.fillRect(0, 0, 96, 64);
    for (let i = 0; i < 96; i++) {
      ctx.fillStyle = 'hsl(' + String((i * 137) % 360) + ' 70% 55%)';
      ctx.fillRect((i % 12) * 8, Math.floor(i / 12) * 8, 6, 6);
    }
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const [chooser] = await Promise.all([
    station.waitForEvent('filechooser'),
    panel.getByRole('button', { name: 'attach photo or voice' }).click(),
  ]);
  await chooser.setFiles({
    name: 'fixture.png',
    mimeType: 'image/png',
    buffer: Buffer.from(png, 'base64'),
  });
  await expect(panel.getByRole('status')).toHaveText('announcement queued');
  await expect
    .poll(() => radio.channelSends.some((s) => parseEnvelope(s.text)?.kind === 'photo'))
    .toBe(true);
  await panel.getByRole('button', { name: 'close attachments' }).click();
  const outbound = station.locator('article[data-direction="outbound"] figure').last();
  await expect(outbound.getByRole('img', { name: 'mesh photo' })).toBeVisible();
  const encoded = await station.evaluate(async () => {
    const conversation =
      document.querySelector<HTMLElement>('.station-chat')!.dataset.conversationId!;
    const { artifacts } = await window.station.mediaList('default', conversation);
    const item = artifacts.find((row) => row.origin === 'self' && row.media_kind === 'photo')!;
    return window.station.mediaContent('default', item.artifact_id);
  });
  const { artifact, body_base64 } = encoded;
  const body = Buffer.from(body_base64, 'base64');
  const photoSid = 105;
  const caption = 'ridge color test';
  radio.receiveChannel(
    1,
    'Lookout: ' + envelopeText({ ...artifact, kind: 'photo', sid: photoSid, caption }),
    Math.floor(Date.now() / 1000),
  );
  await expect
    .poll(() => radio.mediaSends.some((frame) => parseFetch(frame.bytes)?.sid === photoSid), {
      timeout: 15000,
    })
    .toBe(true);
  const photo = station
    .locator('article')
    .filter({ hasText: caption })
    .getByRole('figure', { name: 'mesh photo attachment' });
  const parts = Array.from({ length: artifact.packets }, (_, i) =>
    encodeData(photoSid, i, body.subarray(i * 156, (i + 1) * 156)),
  );
  expect(parts.length).toBeGreaterThan(1);
  radio.receiveMedia(1, parts[0]);
  await expect(photo.getByText('1/' + String(artifact.packets) + ' packets')).toBeVisible();
  for (const part of parts.slice(1)) radio.receiveMedia(1, part);
  const inline = photo.getByRole('img', { name: caption });
  await expect(inline).toBeVisible();
  await expect
    .poll(() => inline.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  await photo.getByRole('button', { name: 'enlarge photo' }).click();
  await expect(photo.getByRole('dialog', { name: 'full size mesh photo' })).toBeVisible();
  await photo.getByRole('button', { name: 'close photo' }).click();
}
