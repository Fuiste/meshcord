import { type ElectronApplication, expect, type Page } from '@playwright/test';

import type { startMeshcoreRadio } from './meshcore-radio';
import { openStationTool } from './station-tool';

export async function verifyNotifications(
  app: ElectronApplication,
  station: Page,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
  cli: (...args: string[]) => Promise<unknown>,
) {
  // Keep all OS notifications inside this test-owned Electron main process.
  await app.evaluate(({ Notification }) => {
    const fixture: { title: string; body: string; notice: Electron.Notification }[] = [];
    Object.assign(globalThis, { stationNoticeFixture: fixture });
    Notification.isSupported = () => true;
    Notification.prototype.show = function () {
      fixture.push({ title: this.title, body: this.body, notice: this });
    };
    Notification.prototype.close = function () {
      this.emit('close');
    };
  });
  const notices = () =>
    app.evaluate(() =>
      (Reflect.get(globalThis, 'stationNoticeFixture') as { body: string }[]).map((r) => r.body),
    );
  const stats = (await cli('chat', 'list')) as {
    conversations: { name: string; conversation_id: string; radio_id: string }[];
  };
  const beta = stats.conversations.find((c) => c.name === 'Beta')!;
  await openStationTool(station, 'profile');
  await station.getByLabel('notify for unread conversations').check();
  await station.getByRole('button', { name: 'chat', exact: true }).click();
  await station.getByRole('button', { name: 'Alpha', exact: true }).click();
  const click = station.getByRole('button', { name: 'channels', exact: true });
  await click.click();
  radio.receiveChannel(2, 'Lookout: notification fixture one');
  await expect(station.getByRole('button', { name: 'channels, 1 unread' })).toBeVisible();
  await expect.poll(notices).toEqual(['1 unread message']);
  await station.getByRole('button', { name: 'channels, 1 unread' }).click();
  const betaRow = station.getByRole('button', { name: 'Beta, 1 unread' });
  await betaRow.hover();
  await station.getByRole('button', { name: 'mute Beta', exact: true }).click();
  const muted = station.getByRole('button', { name: 'Beta, muted', exact: true });
  await expect(muted).toBeVisible();
  await expect(muted.locator('.station-count')).toHaveCount(0);
  await expect(station.getByRole('button', { name: 'Alpha', exact: true })).toHaveAttribute(
    'aria-current',
    'true',
  );
  await click.click();
  await expect(station.getByRole('button', { name: 'channels', exact: true })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  radio.receiveChannel(2, 'Lookout: muted notification fixture');
  await click.click();
  await expect(muted).toBeVisible();
  await expect(station.getByRole('button', { name: 'unmute Beta', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect
    .poll(() => cli('chat', 'list'))
    .toMatchObject({
      conversations: expect.arrayContaining([
        expect.objectContaining({
          conversation_id: beta.conversation_id,
          muted: true,
          unread_count: 2,
        }),
      ]),
    });
  expect(await notices()).toHaveLength(1);
  await cli('chat', 'unmute', beta.conversation_id, '--radio', beta.radio_id);
  await expect(station.getByRole('button', { name: 'Beta, 2 unread' })).toBeVisible();
  expect(await notices()).toHaveLength(1);
  radio.receiveChannel(2, 'Lookout: notification fixture target');
  await expect.poll(notices).toEqual(['1 unread message', '3 unread messages']);
  await app.evaluate(() => {
    const rows = Reflect.get(globalThis, 'stationNoticeFixture') as {
      notice: Electron.Notification;
    }[];
    rows.at(-1)!.notice.emit('click');
  });
  await expect(station.locator('.station-message[data-match]')).toContainText(
    'notification fixture target',
  );
  await expect(station.getByRole('button', { name: 'Beta, 3 unread' })).toBeVisible();
  await station.getByRole('button', { name: 'newest messages' }).click();
  await expect(station.getByRole('button', { name: 'Beta', exact: true })).toBeVisible();
  await station.getByRole('button', { name: 'Alpha', exact: true }).click();
  const baseline = (await notices()).length;
  radio.receiveChannel(2, 'Lookout: MECP/0/D01 M01 #exercise');
  await expect(station.getByRole('button', { name: 'Beta, 1 unread' })).toBeVisible();
  await expect
    .poll(() => cli('incident', 'list'))
    .toMatchObject({ incidents: [expect.objectContaining({ drill: true })] });
  radio.receiveChannel(2, 'Lookout: check the D01 shelf');
  await expect.poll(notices).toHaveLength(baseline + 1);
  expect((await notices()).at(-1)).toBe('2 unread messages');
  await openStationTool(station, 'profile');
  await station.getByLabel('notify for unread conversations').uncheck();
}
