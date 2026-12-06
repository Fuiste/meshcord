import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { expect, test } from '@playwright/test';

import {
  authorizeE2eProfile,
  closeApp,
  disposeUserData,
  launchApp,
  type LaunchedApp,
  repoRoot,
} from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';
import { verifyAppearance } from './fixtures/station-appearance-desktop';
import { verifyStationIdentity } from './fixtures/station-identity-desktop';
import { verifyInterchange } from './fixtures/station-interchange-desktop';
import { verifyLocalMapPack } from './fixtures/station-map-pack-desktop';
import { verifyStationMedia } from './fixtures/station-media-desktop';
import { verifyNavigation } from './fixtures/station-navigation-desktop';
import { verifyNotifications } from './fixtures/station-notification-desktop';
import { verifyProfileTransfer } from './fixtures/station-profile-desktop';
import { verifyStationReflow } from './fixtures/station-reflow-desktop';
import { verifyStationRepeater } from './fixtures/station-repeater-desktop';
import { verifyReportDraft } from './fixtures/station-report-draft';
import { verifyRoomMembership } from './fixtures/station-room-desktop';
import { verifyBroadcasts } from './fixtures/station-schedule-desktop';
import { verifyChannelScope } from './fixtures/station-scope-desktop';
import { verifyStationSettings } from './fixtures/station-settings-desktop';

test('station desktop and cli share radio ownership, chat and read marks', async () => {
  test.setTimeout(120000);
  const root = await mkdtemp(join(tmpdir(), 'mesh-e2e-'));
  authorizeE2eProfile(root);
  const home = join(root, 'stations');
  const env = { ...process.env, MESHCORD_STATION_HOME: home };
  const cli = join(repoRoot, 'dist-electron', 'station', 'meshcord.cjs');
  const server = spawn(process.execPath, [cli, 'serve'], {
    env,
    windowsHide: true,
    stdio: 'ignore',
  });
  const exited = once(server, 'exit');
  const radio = await startMeshcoreRadio();
  const juniper = radio.addChatContact(51, 'Juniper Base');
  radio.setContactPosition(juniper, 47.62, -122.35);
  const lookout = radio.addChatContact(52, 'West Lookout');
  radio.setContactPosition(lookout, 47.7, -122.64);
  radio.addChatContact(53, 'Ridge Mobile');
  radio.addRepeater(54, 'Ridge Relay');
  radio.setRoomPosition('Alpha Room', 47.89, -122.34);
  let app: LaunchedApp | undefined;
  const command = async (...args: string[]) => {
    const { stdout } = await promisify(execFile)(process.execPath, [cli, '--json', ...args], {
      env,
      windowsHide: true,
      timeout: 15000,
    });
    return JSON.parse(stdout) as unknown;
  };
  try {
    await expect
      .poll(
        async () =>
          access(join(home, 'default', 'station-local', 'endpoint.json')).then(
            () => true,
            () => false,
          ),
        { timeout: 20000 },
      )
      .toBe(true);
    app = await launchApp({ stationHome: home });
    const station = app.page;
    await station.getByRole('button', { name: 'open station' }).click();
    await expect(station.getByRole('heading', { name: 'add a usb companion' })).toBeVisible();
    await station.getByRole('button', { name: 'tcp', exact: true }).click();
    await station.getByRole('textbox', { name: 'host', exact: true }).fill('127.0.0.1');
    await station.getByRole('spinbutton', { name: 'port', exact: true }).fill(String(radio.port));
    await station.getByRole('button', { name: 'add companion', exact: true }).click();
    await station.getByRole('button', { name: 'connect', exact: true }).click();
    await expect(station.getByRole('button', { name: 'disconnect', exact: true })).toBeVisible();
    await station.getByRole('button', { name: 'chat', exact: true }).click();
    await station.getByRole('button', { name: 'Alpha', exact: true }).click();
    const now = Math.floor(Date.now() / 1000);
    const futureRadioTime = now + 3 * 86400;
    radio.receiveChannel(1, 'Lookout: bridge is open', futureRadioTime);
    await expect(station.getByText('bridge is open', { exact: true }).last()).toBeVisible();
    await station.bringToFront();
    await expect(station.getByRole('button', { name: 'mark read' })).toHaveCount(0);
    await station.getByRole('textbox', { name: 'message Alpha' }).fill('copy from desktop');
    await station.getByRole('button', { name: 'send', exact: true }).click();
    await expect.poll(() => radio.channelSends.length).toBe(1);
    const timelineRows = station.locator('article.station-message');
    await expect(timelineRows.last()).toContainText('copy from desktop');
    const page = (await command('chat', 'list')) as {
      conversations: { name: string; conversation_id: string; unread_count: number }[];
    };
    const alpha = page.conversations.find((c) => c.name === 'Alpha');
    expect(alpha?.unread_count).toBe(0);
    expect(await command('chat', 'history', alpha!.conversation_id)).toMatchObject({
      messages: [
        { text: 'copy from desktop', direction: 'outbound' },
        { text: 'bridge is open', direction: 'inbound', timestamp: futureRadioTime * 1000 },
      ],
    });
    radio.receiveChannel(1, 'Juniper: field team is at the south crossing.', now - 4 * 86400);
    await expect(timelineRows.last()).toContainText('field team is at the south crossing.');
    for (const row of [timelineRows.first(), timelineRows.last()]) {
      const observed = await row.locator('header time').getAttribute('datetime');
      expect(Date.parse(observed!)).toBeGreaterThanOrEqual(now * 1000);
      expect(Date.parse(observed!)).toBeLessThanOrEqual(Date.now());
    }
    radio.receiveChannel(2, 'Lookout: next check-in in ten minutes', now + 2);
    await expect(station.getByRole('button', { name: 'Beta, 1 unread' })).toBeVisible();
    await station.getByRole('textbox', { name: 'message Alpha' }).fill('meet at the trailhead');
    const capture = async (name: string) => {
      const path = test.info().outputPath(name + '.png');
      await station.screenshot({ path });
      await test.info().attach(name, { path, contentType: 'image/png' });
    };
    await station.getByRole('button', { name: 'appearance', exact: true }).click();
    await station.getByRole('radio', { name: 'night', exact: true }).check();
    await station.getByRole('button', { name: 'save appearance' }).click();
    await expect(station.getByRole('button', { name: 'Alpha, 1 unread' })).toHaveCount(0);
    await capture('station-chat');
    const originalSize = await app.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      const size = win.getContentSize();
      win.setContentSize(1340, 820);
      return size;
    });
    try {
      await station.getByRole('button', { name: 'send details', exact: true }).click();
      await expect(station.getByRole('complementary', { name: 'message inspector' })).toBeVisible();
      await capture('station-chat-details');
      await station.getByRole('button', { name: 'close message details' }).click();
      await station.getByRole('button', { name: 'attachments', exact: true }).click();
      await expect(station.getByRole('heading', { name: 'attachments' })).toBeVisible();
      await capture('station-chat-attachments');
      await station.getByRole('button', { name: 'close attachments' }).click();
    } finally {
      await app.app.evaluate(({ BrowserWindow }, size) => {
        BrowserWindow.getAllWindows()[0].setContentSize(size[0], size[1]);
      }, originalSize);
    }
    await verifyAppearance(app.app, station, capture);
    await expect(station.locator('html')).toHaveAttribute('data-theme', 'night');
    await expect(station.getByRole('textbox', { name: 'message Alpha' })).toHaveValue(
      'meet at the trailhead',
    );
    await verifyReportDraft(station, radio, command);
    await verifyStationReflow(app.app, station);
    await station.getByRole('button', { name: 'appearance', exact: true }).click();
    await station.getByRole('radio', { name: 'daylight', exact: true }).check();
    await station.getByRole('button', { name: 'save appearance' }).click();
    await station.getByRole('button', { name: 'search messages' }).click();
    const searchDialog = station.getByRole('dialog', { name: 'search messages' });
    const searchBox = searchDialog.getByRole('searchbox', { name: 'search phrase' });
    const bounds = await searchDialog.boundingBox();
    const inputBounds = await searchBox.boundingBox();
    expect(bounds!.width).toBeLessThan(900);
    expect(inputBounds!.height).toBeLessThan(80);
    await expect(searchBox).toBeFocused();
    await capture('station-search');
    await searchBox.fill('next check-in');
    await station.getByRole('button', { name: 'search', exact: true }).click();
    await station
      .locator('.station-results')
      .getByRole('button', { name: /next check-in/ })
      .click();
    await expect(station.locator('[data-match]')).toContainText('next check-in');
    await station.getByRole('button', { name: 'appearance', exact: true }).click();
    await station.getByRole('radio', { name: 'night', exact: true }).check();
    await station.getByRole('button', { name: 'save appearance' }).click();
    radio.receiveChannel(2, 'Lookout: marker is ready', now + 3);
    await expect(station.getByRole('button', { name: 'Beta, 2 unread' })).toBeVisible();
    await station.getByRole('button', { name: 'newest messages' }).click();
    await expect(station.getByRole('button', { name: 'Beta, 2 unread' })).toHaveCount(0);
    await station.getByRole('button', { name: 'Alpha', exact: true }).click();
    for (const strength of [-102, -93, -101, -88, -96, -84]) {
      radio.pushRxLog(Buffer.from([0x15, 0]), -2, strength);
      await new Promise((resolve) => setTimeout(resolve, 65));
    }
    await station.getByRole('button', { name: 'spectrum', exact: true }).click();
    await expect(station.getByText('6 captured packets', { exact: false })).toBeVisible();
    await expect(station.locator('.receiver-packet')).toHaveCount(6);
    await station.getByRole('slider', { name: 'selected observation' }).press('ArrowLeft');
    await expect(station.getByRole('button', { name: 'resume live' })).toBeVisible();
    await capture('station-spectrum');
    await station.getByRole('button', { name: 'network', exact: true }).click();
    await expect(station.getByRole('button', { name: 'Ridge Mobile', exact: true })).toBeVisible();
    await station.getByRole('button', { name: 'Juniper Base', exact: true }).click();
    await expect(station.getByRole('region', { name: 'selected station' })).toContainText(juniper);
    const inspector = station.getByRole('dialog', { name: 'Juniper Base' });
    await inspector.getByRole('button', { name: 'add to favorites' }).click();
    await expect(inspector.getByRole('button', { name: 'remove from favorites' })).toBeVisible();
    await inspector.getByRole('button', { name: 'remove from favorites' }).click();
    await expect(inspector.getByRole('button', { name: 'add to favorites' })).toBeVisible();
    await capture('station-network');
    await station.getByRole('button', { name: 'close details' }).click();
    const remoteTiles: string[] = [];
    const countRequests = (req: { url(): string }) => {
      if (/^https?:/.test(req.url()) && !/localhost|127\.0\.0\.1/.test(req.url()))
        remoteTiles.push(req.url());
    };
    station.on('request', countRequests);
    await station.getByRole('button', { name: 'map', exact: true }).click();
    await expect(
      station.getByRole('region', { name: 'offline station map', exact: false }),
    ).toBeVisible();
    await expect(station.getByRole('button', { name: 'West Lookout', exact: true })).toBeVisible();
    await expect(station.getByRole('button', { name: 'Ridge Mobile', exact: true })).toHaveCount(0);
    await station.getByRole('button', { name: 'Juniper Base', exact: true }).click();
    await expect(station.locator('.leaflet-tooltip')).toContainText('Juniper Base');
    await capture('station-map');
    expect(remoteTiles).toHaveLength(0);
    station.off('request', countRequests);
    await station.getByRole('button', { name: 'boards', exact: true }).click();
    await expect(station.locator('main')).toContainText('board contact');
    await station.getByRole('combobox', { name: /board contact/ }).selectOption(juniper);
    await station.getByRole('button', { name: 'save board host' }).click();
    const replyAsHost = async (count: number, payload: unknown[]) => {
      await expect.poll(() => radio.directSends.length).toBe(count);
      const outgoing = radio.directSends[count - 1].text;
      const rid = /^!cc1 ([0-9a-f]{12}) /.exec(outgoing)?.[1];
      if (!rid) throw new Error('missing board request id');
      radio.receiveDirect(
        51,
        'cc1 ' + rid + ' 1/1 ' + Buffer.from(JSON.stringify(payload)).toString('base64url'),
      );
    };
    const baseline = radio.directSends.length;
    const stamp = '2026-12-03 16:42:00';
    await station.getByRole('button', { name: 'fetch index from host' }).click();
    await replyAsHost(baseline + 1, ['list', null, [['bridge', 'trail conditions', 1, stamp]]]);
    await station.getByRole('button', { name: /trail conditions/ }).click();
    expect(radio.directSends.length).toBe(baseline + 1);
    await station.getByRole('button', { name: 'fetch thread from host' }).click();
    await replyAsHost(baseline + 2, [
      'read',
      null,
      [['Juniper', stamp, 'the south crossing is open.']],
    ]);
    await expect(station.getByText('the south crossing is open.', { exact: true })).toBeVisible();
    await station.getByRole('button', { name: 'reply', exact: true }).click();
    await station.getByLabel('post text').fill('copy, team arriving shortly');
    await station.getByRole('button', { name: 'send reply' }).click();
    await replyAsHost(baseline + 3, ['saved', 'd', 'bridge', 'Test Radio', stamp, 2]);
    await expect(station.getByText(/saved by host · attempt 1/)).toBeVisible();
    await capture('station-boards');
    await station.getByRole('button', { name: 'spectrum', exact: true }).click();
    await station.getByText('observations table', { exact: false }).click();
    await expect(station.getByRole('cell', { name: 'meshcore.rx_log' })).toHaveCount(6);
    await verifyStationMedia(station, radio);
    await verifyStationSettings(station, command, capture, radio.receiveChannel);
    await verifyStationRepeater(station);
    await verifyBroadcasts(station, radio, command, capture);
    await verifyRoomMembership(station, capture);
    await verifyNotifications(app.app, station, radio, command);
    await verifyNavigation(app.app, station, radio, command, capture);
    await verifyInterchange(app.app, station, root, command);
    await verifyLocalMapPack(app.app, station, root, radio, command, capture);
    await verifyChannelScope(station, radio, command, alpha!.conversation_id);
    await verifyStationIdentity(station, command);
    await verifyProfileTransfer(app.app, station, root, capture);
    await station.close();
    await closeApp(app);
    app = undefined;
    expect(await command('station', 'status')).toMatchObject({ radios: [{ name: 'Test Radio' }] });
  } finally {
    try {
      if (app) await closeApp(app);
    } finally {
      server.kill();
      await exited;
      await radio.close();
      await disposeUserData(root);
    }
  }
});
