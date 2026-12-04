import { expect, type Page, test } from '@playwright/test';

import { encodeMeshcoreGroupText } from '../../src/shared/meshcoreGroupText';
import type { startMeshcoreRadio } from './meshcore-radio';

export async function verifyStationChatter(
  page: Page,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
  repeaterKey: string,
) {
  await page.getByRole('button', { name: 'Alpha', exact: true }).click();
  const rows = page.locator('article[data-message-id]');
  const text = 'the alder trail is clear';
  const composer = page.getByRole('textbox', { name: 'message Alpha' });
  await composer.fill(text);
  await page.getByRole('button', { name: 'send', exact: true }).click();
  await expect.poll(() => radio.channelSends.find((send) => send.text === text)).toBeTruthy();
  const sent = radio.channelSends.find((send) => send.text === text)!;
  const own = rows.filter({ hasText: text });
  await expect(own).toHaveAttribute('data-direction', 'outbound');
  const ownHeader = page.locator('article[data-direction="outbound"] header strong').first();
  await expect(ownHeader).toHaveText('you');
  const contactHeader = rows.filter({ hasText: 'bridge observation' }).locator('header strong');
  expect(await ownHeader.evaluate((el) => getComputedStyle(el).color)).not.toEqual(
    await contactHeader.evaluate((el) => getComputedStyle(el).color),
  );
  const ownGlyph = page.locator('article[data-direction="outbound"] svg.station-avatar').first();
  const otherGlyph = rows.filter({ hasText: 'bridge observation' }).locator('svg.station-avatar');
  await expect(ownGlyph.locator('path')).toHaveCount(3);
  expect(await ownGlyph.locator('path').first().getAttribute('d')).not.toBe(
    await otherGlyph.locator('path').first().getAttribute('d'),
  );

  const payload = encodeMeshcoreGroupText(
    Buffer.alloc(16, 2),
    sent.timestamp,
    'Test Radio: ' + text,
  );
  const known = Buffer.from(repeaterKey.slice(0, 4), 'hex');
  radio.pushRxLog(Buffer.concat([Buffer.from([0x15, 0x41]), known, payload]), 4, -85);
  await own.hover();
  await own.getByRole('button', { name: 'send details', exact: true }).click();
  const inspector = page.getByRole('complementary', { name: 'message inspector' });
  const heard = inspector.getByRole('region', { name: 'repeaters heard' });
  await expect(heard.getByRole('listitem').filter({ hasText: 'ridge lookout' })).toHaveCount(1);
  // Same message, different final relay. Seeing the first repeater earlier on this route
  // does not mean that the receiver directly heard it a second time.
  radio.pushRxLog(
    Buffer.concat([Buffer.from([0x15, 0x42]), known, Buffer.from([0xee, 0xff]), payload]),
    -2,
    -91,
  );
  const unknown = heard.getByRole('listitem').filter({ hasText: /unknown repeater/i });
  await expect(unknown).toContainText(/eeff/i);
  await inspector.getByRole('button', { name: 'close message details' }).click();

  radio.receiveChannel(
    1,
    'Juniper: @[Test Radio#' + String(sent.timestamp) + '] heard you on the ridge',
    sent.timestamp + 1,
  );
  const reply = rows.filter({ hasText: 'heard you on the ridge' });
  await expect(reply).toHaveAttribute('data-attention', 'reply');
  await expect(reply).toContainText('replied to you');
  radio.receiveChannel(1, 'Juniper: checking in @Test Radio, copy?', sent.timestamp + 2);
  const mention = rows.filter({ hasText: 'checking in' });
  await expect(mention).toHaveAttribute('data-attention', 'mention');
  await expect(mention.locator('mark')).toHaveText('@Test Radio');
  radio.receiveChannel(1, 'Juniper: page @Test Radiology instead', sent.timestamp + 3);
  const other = rows.filter({ hasText: 'page @Test Radiology' });
  await expect(other).toBeVisible();
  await expect(other).not.toHaveAttribute('data-attention', /.+/);
  await own.getByRole('button', { name: 'send details', exact: true }).click();
  await expect(heard).toContainText('ridge lookout');
  await page.screenshot({ path: test.info().outputPath('station-chatter.png') });
}
