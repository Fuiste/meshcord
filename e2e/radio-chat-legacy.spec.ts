import { expect, test } from '@playwright/test';

import {
  launchApp,
  type LaunchedApp,
  openPanel,
  resizeChatWindow,
  teardownApp,
} from './electronApp';

let launched: LaunchedApp;
test.afterEach(async () => {
  if (launched) await teardownApp(launched);
});

test('same-session DM tab order across protocols with keyboard and touch reorder', async () => {
  const testInfo = test.info();
  test.setTimeout(120_000);
  launched = await launchApp();
  const { page } = launched;

  for (const name of ['Meshtastic', 'MeshCore', 'Reticulum']) {
    await resizeChatWindow(launched, 1280, 900);
    await page.getByRole('radio', { name: `Switch to ${name}` }).click();
    await openPanel(page, 'Chat');
    for (const width of [1024, 768, 390]) {
      await resizeChatWindow(launched, width, 844);
      await expect(page.getByText('DMs', { exact: true })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await expect(
        page
          .getByRole('group', { name: 'DMs', exact: true })
          .getByRole('button', { name: 'Order chats' }),
      ).toBeVisible();
    }
    const tools = page.getByRole('group', { name: 'Conversation tools', exact: true });
    await expect(
      tools
        .getByRole('group', { name: 'DMs', exact: true })
        .getByRole('button', { name: 'Order chats' }),
    ).toBeDisabled();
  }
  await page.evaluate(() => {
    for (const protocol of ['meshtastic', 'meshcore', 'reticulum'])
      localStorage.setItem(`mesh-client:openDmTabs:${protocol}`, '[42,43,44]');
  });
  await page.reload();
  for (const name of ['Meshtastic', 'MeshCore', 'Reticulum']) {
    await resizeChatWindow(launched, 1280, 900);
    await page.getByRole('radio', { name: `Switch to ${name}` }).click();
    await openPanel(page, 'Chat');
    await expect(page.getByText('DMs', { exact: true })).toHaveCount(0);
    const orderButton = page
      .getByRole('group', { name: 'DMs', exact: true })
      .getByRole('button', { name: 'Order chats' });
    await expect(orderButton).toBeEnabled();
    await expect(orderButton).toHaveAttribute('title', 'Order chats: DMs');
    await orderButton.click();
    const dialog = page.getByRole('dialog', { name: 'Order chats' });
    await expect(dialog.locator('li')).toHaveCount(3);
    const before = await dialog
      .locator('li')
      .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.chatOrderId));
    const lastHandle = dialog.getByRole('button', { name: /^Drag / }).last();
    await lastHandle.focus();
    await page.keyboard.press('ArrowUp');
    const desired = [before[0], before[2], before[1]];
    await expect
      .poll(() =>
        dialog
          .locator('li')
          .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.chatOrderId)),
      )
      .toEqual(desired);
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    // Pre-connect order is session-only (no :0: writes). Confirm nothing was persisted
    // under the legacy unresolved scope, then re-open the dialog in this session.
    expect(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((key) => key.includes('chatOrder') && key.includes(':0:')),
      ),
    ).toEqual([]);
    await orderButton.click();
    await expect
      .poll(() =>
        dialog
          .locator('li')
          .evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.chatOrderId)),
      )
      .toEqual(desired);
    await page.keyboard.press('Escape');
    await expect(orderButton).toBeEnabled();
    for (const [width, height] of [
      [768, 844],
      [390, 844],
      [390, 645],
    ]) {
      await resizeChatWindow(launched, width, height);
      if (height === 645) {
        await expect.poll(() => page.evaluate(() => innerHeight)).toBe(645);
        // Inactive-protocol Chat panels stay mounted; scope to the visible panel.
        const conversationRow = page.locator(
          '[data-panel-anchor="Chat"]:visible [data-testid="chat-conversation-row"]',
        );
        await expect
          .poll(() => conversationRow.evaluate((row) => row.clientHeight))
          .toBeGreaterThan(0);
      }
      if (height === 645 && name !== 'Reticulum') {
        await expect(
          page.getByRole('button', { name: 'Dismiss location prompt for this session' }),
        ).toBeVisible();
      }
      await expect(orderButton).toBeVisible();
      await orderButton.click();
      await expect(page.getByRole('dialog').locator('li')).toHaveCount(3);
      await page.keyboard.press('Escape');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await page.screenshot({ path: testInfo.outputPath(`dm-${name}-phone.png`) });
    await orderButton.click();
    const handles = dialog.getByRole('button', { name: /^Drag / });
    const first = await handles.first().boundingBox();
    const last = await handles.last().boundingBox();
    if (!first || !last) throw new Error('Touch handles missing');
    const original = await dialog.locator('li').first().getAttribute('data-chat-order-id');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: first.x + 12, y: first.y + 12 }],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: last.x + 12, y: last.y + 12 }],
    });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(dialog.locator('li').last()).toHaveAttribute('data-chat-order-id', original!);
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await cdp.detach();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }

  expect(launched.crashed).toBe(false);
});
