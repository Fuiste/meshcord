import { type ElectronApplication, expect, type Page } from '@playwright/test';

import type { startMeshcoreRadio } from './meshcore-radio';
import { openStationTool as tool } from './station-tool';

async function resize(app: ElectronApplication, width: number, height: number) {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const win = BrowserWindow.getAllWindows().find((win) =>
        new URL(win.webContents.getURL()).pathname.endsWith('station.html'),
      );
      if (!win) throw new Error('fixture station window missing');
      win.setMinimumSize(320, 430);
      win.setContentSize(size.width, size.height);
    },
    { width, height },
  );
}

export async function verifyNavigation(
  app: ElectronApplication,
  page: Page,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
  cli: (...args: string[]) => Promise<unknown>,
  capture: (name: string) => Promise<void>,
) {
  const size = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
  const traffic = page.getByRole('button', { name: /^open packet inspector ·/ });
  await expect(traffic).toHaveAccessibleName(/\d+ packets in the last minute/);
  await traffic.click();
  const inspect = page.getByRole('button', { name: /inspect packet/ }).first();
  await expect(inspect).toHaveCSS('font-family', /mono|consolas/i);
  await inspect.click();
  await expect(page.getByLabel('received bytes')).toBeVisible();
  await capture('station-monitor');
  await tool(page, 'observed paths');
  await expect(page.getByRole('heading', { name: 'observed paths' })).toBeVisible();
  await tool(page, 'station diagnostics');
  await expect(page.getByRole('heading', { name: 'station diagnostics' })).toBeVisible();
  await page.getByRole('button', { name: 'stop station…' }).click();
  await expect(page.getByRole('button', { name: 'confirm stop station' })).toBeVisible();
  await page.getByRole('button', { name: 'cancel', exact: true }).click();
  await capture('station-diagnostics');
  await tool(page, 'activity log');
  await expect(page.getByRole('heading', { name: 'activity log' })).toBeVisible();
  const log = (await cli('monitor', 'activity')) as {
    events: { seq: number }[];
    next: number | null;
  };
  expect(log.events.length).toBeGreaterThan(0);
  if (log.next) {
    const next = (await cli('monitor', 'activity', '--before', String(log.next))) as {
      events: { seq: number }[];
    };
    expect(next.events[0].seq).toBeLessThan(log.next);
  }
  await tool(page, 'team roster');
  await expect(page.getByRole('button', { name: 'roster', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'all tools', exact: true }).click();
  await page.getByText('toolbar shortcuts', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'profile', exact: true }).uncheck();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'profile', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'all tools', exact: true }).click();
  await page.getByText('toolbar shortcuts', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'profile', exact: true }).check();
  await page.keyboard.press('Escape');

  for (const width of [1280, 1024, 390]) {
    await resize(app, width, 700);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
    await tool(page, 'boards');
    await expect(page.getByRole('heading', { name: 'boards', exact: true })).toBeVisible();
    await tool(page, 'map');
    await expect(page.getByRole('heading', { name: 'map', exact: true })).toBeVisible();
    await tool(page, 'network');
    await expect(page.getByRole('heading', { name: 'network', exact: true })).toBeVisible();
    await tool(page, 'chat');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await resize(app, size.width, size.height);
  await page.getByRole('button', { name: /^Alpha(?:,|$)/ }).click();
  const transcript = page.getByRole('region', { name: 'message history' });
  for (let i = 0; i < 75; i++) radio.receiveChannel(1, 'hiker: navigation sample ' + String(i));
  await expect(transcript.getByText('navigation sample 74', { exact: true })).toBeVisible();
  await transcript.getByRole('button', { name: 'older messages' }).click();
  await expect(transcript.getByRole('button', { name: 'newest messages' })).toBeVisible();
  await expect(transcript.getByText('navigation sample 74', { exact: true })).toHaveCount(0);
  await transcript.focus();
  await transcript.press('Home');
  const anchor = await transcript
    .locator('[data-message-id]')
    .first()
    .getAttribute('data-message-id');
  await page.getByRole('textbox', { name: 'message Alpha' }).fill('draft retained across tools');
  await tool(page, 'map');
  radio.receiveChannel(1, 'hiker: while reading the map');
  await tool(page, 'chat');
  await expect(transcript.getByRole('button', { name: 'newest messages' })).toBeVisible();
  await expect(transcript.locator('[data-message-id]').first()).toHaveAttribute(
    'data-message-id',
    anchor!,
  );
  await expect(page.getByRole('textbox', { name: 'message Alpha' })).toHaveValue(
    'draft retained across tools',
  );
  await tool(page, 'incidents');
  radio.receiveChannel(0, 'shelter: MECP/2/M01 #valley');
  await page.getByRole('button', { name: /valley/ }).click();
  const detail = page.getByRole('region', { name: 'incident detail' });
  await expect(detail).toContainText('valley');
  const before = radio.channelSends.length;
  await detail.getByRole('textbox').fill('shelter contacted by the desk');
  await detail.getByRole('button', { name: 'save note' }).click();
  await expect(detail).toContainText('shelter contacted by the desk');
  expect(radio.channelSends).toHaveLength(before);
  await detail.getByRole('button', { name: 'acknowledge report' }).click();
  await expect.poll(() => radio.channelSends.length).toBe(before + 1);
  await expect(detail).toContainText('ack queued');
  await capture('station-incident');
  await detail.getByRole('button', { name: 'resolve locally' }).click();
  await expect
    .poll(() => cli('incident', 'closed'))
    .toMatchObject({ incidents: [{ status: 'resolved' }] });
  expect(radio.channelSends).toHaveLength(before + 1);
}
