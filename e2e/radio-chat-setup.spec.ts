import { expect, type Page, test } from '@playwright/test';

import type { ElectronAPI } from '../src/shared/electron-api.types';
import {
  closeApp,
  launchApp,
  type LaunchedApp,
  navName,
  resizeChatWindow,
  revealSettingInPage,
  teardownApp,
} from './electronApp';
import { openTool, openWorkspaceActions } from './fixtures/meshcord-navigation';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';

let launched: LaunchedApp;
let radio: Awaited<ReturnType<typeof startMeshcoreRadio>>;
test.afterEach(async () => {
  if (launched) {
    launched.retainUserData = false;
    await teardownApp(launched);
  }
  if (radio) await radio.close();
});

const syncLabel = { name: /^(Sync chats from radio|Reading chats from radio…)$/ };

/** The action's own announcement is distinct from the visible workspace toast. */
function syncAnnouncement(page: LaunchedApp['page'], role: 'status' | 'alert', text: string) {
  return page.locator('[data-workspace-actions-panel]').getByRole(role).filter({ hasText: text });
}

test('fresh opt-in defaults, radio import/sync, drag/A–Z and restart persistence', async () => {
  test.setTimeout(120_000);
  radio = await startMeshcoreRadio();
  launched = await launchApp({ retainUserData: true });
  let page = launched.page;
  await openTool(page, 'App');
  await page.getByText('GPS / Location', { exact: true }).click();
  const sharing = page.getByRole('checkbox', { name: 'Share my location', exact: true });
  await expect(sharing).not.toBeChecked();
  await sharing.check();
  await page.reload();
  await openTool(page, 'App');
  await page.getByText('GPS / Location', { exact: true }).click();
  await expect(
    page.getByRole('checkbox', { name: 'Share my location', exact: true }),
  ).toBeChecked();
  await page.getByRole('checkbox', { name: 'Share my location', exact: true }).uncheck();

  await openTool(page, 'Connection');
  await page.getByRole('radio', { name: 'TCP/IP', exact: true }).click();
  await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
  await page.locator('#connection-meshcore-tcp-port').fill(String(radio.port));
  await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
  await openTool(page, 'Chat');
  await expect(page.getByRole('button', { name: 'Zulu', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Alpha', exact: true })).toBeVisible();
  expect(radio.commands).not.toContain(14);

  await page.getByRole('button', { name: 'Conversation tools', exact: true }).click();
  await page.getByRole('button', { name: 'Order chats' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Order chats' });
  await dialog.getByRole('button', { name: 'Sort A–Z' }).click();
  await expect(dialog.locator('li')).toHaveText(['Alpha', 'Beta', 'Zulu']);
  // Real pointer events on the drag handle; keep pointer capture throughout movement.
  const handle = dialog.getByRole('button', { name: 'Drag Zulu' });
  const from = await handle.boundingBox();
  const target = await dialog.getByRole('button', { name: 'Drag Alpha' }).boundingBox();
  if (!from || !target) throw new Error('Missing drag handles');
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(dialog.locator('li')).toHaveText(['Zulu', 'Alpha', 'Beta']);
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();

  radio.setChats(['Zulu', 'Alpha', 'Beta', 'Delta'], ['Zulu Room', 'Alpha Room', 'Delta Room']);
  const actions = await openWorkspaceActions(page);
  const sync = actions.getByRole('button', syncLabel);
  await sync.click();
  await expect(syncAnnouncement(page, 'status', 'Chats synced from radio.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delta', exact: true })).toBeVisible();
  radio.setReadFailure(true);
  await sync.click();
  await expect(syncAnnouncement(page, 'alert', 'Could not read chats')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delta', exact: true })).toBeVisible();
  radio.setReadFailure(false);
  await sync.click();
  await expect(syncAnnouncement(page, 'status', 'Chats synced from radio.')).toBeVisible();

  // A complete snapshot clears stale on-radio flags without deleting stored rooms.
  radio.setChats(['Zulu', 'Alpha', 'Beta', 'Delta'], ['Zulu Room', 'Delta Room']);
  await sync.click();
  await expect(syncAnnouncement(page, 'status', 'Chats synced from radio.')).toBeVisible();
  await expect
    .poll(async () =>
      page.evaluate(async () => {
        const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI;
        const contacts = (await api.db.getMeshcoreContacts()) as {
          adv_name: string;
          on_radio: number;
        }[];
        return contacts
          .filter((contact) => contact.adv_name.endsWith('Room'))
          .map((contact) => [contact.adv_name, contact.on_radio])
          .sort();
      }),
    )
    .toEqual([
      ['Alpha Room', 0],
      ['Delta Room', 1],
      ['Zulu Room', 1],
    ]);

  // Rooms that were never joined are listed in Network > Room servers, not Chat > Rooms.
  // Favoriting joins a room, so all three stay in the Rooms list across the restart below.
  await openTool(page, 'RoomServers');
  const roomServers = page.getByRole('tabpanel', { name: navName('Room servers') });
  for (const name of ['Alpha Room', 'Delta Room', 'Zulu Room']) {
    const openLabel = { name: `Open ${name}`, exact: true };
    await roomServers
      .getByRole('listitem')
      .filter({ has: page.getByRole('button', openLabel) })
      .getByRole('button', { name: 'Favorite room', exact: true })
      .click();
    await expect(roomServers.getByRole('button', openLabel)).toHaveCount(0);
  }

  await openTool(page, 'Rooms');
  await expect(page.getByRole('button', { name: /Delta Room/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Order chats' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Sort A–Z' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await launched.app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.setMinimumSize(360, 600);
    win?.setContentSize(390, 844);
  });
  await page.getByRole('button', { name: 'Order chats' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Move Zulu Room up' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  const profile = launched.userDataDir;
  await closeApp(launched);
  launched = await launchApp({ userDataDir: profile });
  page = launched.page;
  await openTool(page, 'Rooms');
  await expect(page.getByRole('button', { name: /Delta Room/ }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Order chats' }).click();
  await expect(page.getByRole('dialog').locator('li')).toHaveText([
    'Alpha Room',
    'Zulu Room',
    'Delta Room',
  ]);
  await page.keyboard.press('Escape');
  expect(launched.crashed).toBe(false);
});

test('stalled radio sync closes the old stream and reconnect recovers', async () => {
  test.setTimeout(90_000);
  radio = await startMeshcoreRadio();
  launched = await launchApp();
  const { page } = launched;
  await openTool(page, 'Connection');
  await page.getByRole('radio', { name: 'TCP/IP', exact: true }).click();
  await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
  await page.locator('#connection-meshcore-tcp-port').fill(String(radio.port));
  await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
  await openTool(page, 'Chat');
  await expect(page.getByRole('button', { name: 'Zulu', exact: true })).toBeVisible();
  radio.setContactStall(true);
  const actions = await openWorkspaceActions(page);
  const sync = actions.getByRole('button', syncLabel);
  await sync.click();
  await expect(sync).toHaveAttribute('aria-busy', 'true');
  await expect(sync).toBeDisabled();
  await expect(syncAnnouncement(page, 'alert', 'Could not read chats')).toBeVisible({
    timeout: 35_000,
  });
  await expect(sync).toBeDisabled();
  radio.setContactStall(false);
  await openTool(page, 'Connection');
  await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
  await openTool(page, 'Chat');
  await openWorkspaceActions(page);
  await expect(sync).toBeEnabled();
  await sync.click();
  await expect(syncAnnouncement(page, 'status', 'Chats synced from radio.')).toBeVisible();
  expect(radio.commands).not.toContain(14);
  expect(launched.crashed).toBe(false);
});

async function checkCompactMacroShelf(page: Page) {
  const disclosure = page.getByRole('button', { name: /Formatting.*Message macros/ });
  await disclosure.click();
  const macros = page.getByRole('toolbar', { name: 'Message macros' });
  const keys = macros.getByRole('button', { name: /^F\d+:/ });
  await expect(keys).toHaveCount(12);
  const format = await page.getByTestId('chat-markdown-toolbar').boundingBox();
  const strip = await macros.boundingBox();
  expect(strip!.y).toBeGreaterThanOrEqual(format!.y + format!.height);
  const fits = await macros.getByRole('button').evaluateAll((buttons) => {
    const bounds = buttons.map((button) => button.getBoundingClientRect());
    return buttons.every((button, i) => {
      const box = bounds[i];
      return (
        button.scrollWidth <= button.clientWidth + 1 &&
        box.left >= 0 &&
        box.right <= innerWidth &&
        bounds
          .slice(i + 1)
          .every(
            (other) =>
              other.left >= box.right ||
              other.right <= box.left ||
              other.top >= box.bottom ||
              other.bottom <= box.top,
          )
      );
    });
  });
  expect(fits).toBe(true);
  await keys.last().click();
  const editor = page.getByRole('dialog', { name: 'Edit macros' });
  await expect(editor.locator('[data-macro-label-index="11"]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await disclosure.click();
}

test('workspace actions and every channel fit at desktop, narrow and phone widths', async () => {
  const testInfo = test.info();
  test.setTimeout(120_000);
  radio = await startMeshcoreRadio();
  const channels = Array.from({ length: 24 }, (_, index) => `Channel ${index + 1}`);
  radio.setChats(channels, ['Test Room']);
  launched = await launchApp();
  const { page } = launched;
  const actions = await openWorkspaceActions(page);
  const sync = actions.getByRole('button', syncLabel);
  await expect(sync).toBeDisabled();
  await openTool(page, 'Connection');
  await page.getByRole('radio', { name: 'TCP/IP', exact: true }).click();
  await page.locator('#connection-meshcore-tcp-host').fill('127.0.0.1');
  await page.locator('#connection-meshcore-tcp-port').fill(String(radio.port));
  await page.locator('[data-setting-anchor="connection.radio.connect"]').click();
  await openTool(page, 'Chat');
  const sidebar = page.locator('#meshcord-conversations');
  const region = sidebar
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Channels', exact: true }) });
  await expect(region.locator('.meshcord-conversation')).toHaveCount(channels.length);
  await openWorkspaceActions(page);
  await expect(sync).toBeEnabled();
  await sync.focus();
  await expect(sync).toHaveText('Sync chats from radio');
  await expect(sync).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(syncAnnouncement(page, 'status', 'Chats synced from radio.')).toBeAttached();

  await page.evaluate(async () => {
    const api = (window as unknown as { electronAPI: ElectronAPI }).electronAPI;
    await api.ai.setEnabled(true);
    await api.ai.setConfig({
      engine: 'local',
      wireFormat: 'ollama',
      baseUrl: 'http://127.0.0.1:11434',
      model: 'layout-test',
    });
  });
  await openTool(page, 'App');
  await revealSettingInPage(page, 'app.aiProvider.enabled');
  await expect(
    page.getByRole('checkbox', { name: 'Enable AI summaries', exact: true }),
  ).toBeChecked();
  await openTool(page, 'Chat');
  for (const [width, height] of [
    [1440, 900],
    [1024, 900],
    [768, 900],
    [390, 900],
    [360, 900],
    [390, 645],
  ]) {
    await resizeChatWindow(launched, width, height);
    const drawer = page.getByRole('button', { name: 'conversations', exact: true });
    await expect(drawer).toHaveCount(width < 768 ? 1 : 0);
    if (width < 768 && (await drawer.getAttribute('aria-expanded')) !== 'true')
      await drawer.click();
    for (const channel of channels)
      await expect(region.getByRole('button', { name: channel, exact: true })).toBeVisible();
    await region.getByRole('button', { name: 'Channel 24', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Channel 24', exact: true })).toBeVisible();
    if (width < 400) await checkCompactMacroShelf(page);
    const tools = page.getByRole('button', { name: 'Conversation tools', exact: true });
    if ((await tools.getAttribute('aria-expanded')) !== 'true') await tools.click();
    await page.getByRole('combobox', { name: 'Summary range' }).selectOption('custom');
    await expect(page.getByRole('spinbutton', { name: 'Custom hours', exact: true })).toBeVisible();
    await tools.click();
    const trigger = page.locator('[data-workspace-actions]');
    await openWorkspaceActions(page);
    for (const control of [
      trigger,
      sync,
      actions.getByRole('button', { name: 'Send flood advert', exact: true }),
      tools,
    ]) {
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({
      path: testInfo.outputPath(`toolbar-${width}-${height}.png`),
    });
    await page.keyboard.press('Escape');
    await expect(actions).toBeHidden();
    await expect(trigger).toBeFocused();
  }
  radio.setReadFailure(true);
  await openWorkspaceActions(page);
  await sync.click();
  await expect(syncAnnouncement(page, 'alert', 'Could not read chats')).toBeAttached();
  await expect(page.locator('[data-toast-stack]').getByText(/Could not read chats/)).toBeVisible();
  radio.setReadFailure(false);
  await sync.click();
  await expect(syncAnnouncement(page, 'status', 'Chats synced from radio.')).toBeAttached();
  expect(launched.crashed).toBe(false);
});
