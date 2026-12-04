import { expect, type Page } from '@playwright/test';

import { TAB_SLOT_IDS } from '../../src/renderer/lib/tabSlotIds';

export const destinations = {
  Chat: 'Chat',
  Friends: 'Friends',
  Rooms: 'Rooms',
  Boards: 'Boards',
  Nodes: 'Contacts',
  TeamContacts: 'Contact Cards',
  TeamRoster: 'Team Roster',
  Modules: 'Repeaters',
  RoomServers: 'Room servers',
  TAK: 'TAK',
  ScheduledBroadcasts: 'Broadcasts',
  Map: 'Map',
  Diagnostics: 'Diagnostics',
  Stats: 'Stats',
  Sniffer: 'Sniffer',
  RF: 'RF',
  Graph: 'Graph',
  Connection: 'Connection',
  Radio: 'Radio',
  Telemetry: 'Telemetry',
  Admin: 'Administration',
  Security: 'Security',
  Incident: 'Incident',
  App: 'App',
} as const;

/** Open the language-independent actions disclosure from any workspace. */
export async function openWorkspaceActions(page: Page) {
  const trigger = page.locator('[data-workspace-actions]');
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  const actions = page.locator('[data-workspace-actions-panel]');
  await expect(actions).toBeVisible();
  return actions;
}

export async function openTool(page: Page, slot: keyof typeof destinations) {
  await page.getByRole('button', { name: 'all tools', exact: true }).click();
  const launcher = page.locator('[data-panel-launcher]');
  await launcher.getByRole('button', { name: destinations[slot], exact: true }).first().click();
  const panel = page.locator('main [role="tabpanel"]').first();
  await expect(panel).toHaveAttribute('id', 'panel-' + String(TAB_SLOT_IDS.indexOf(slot)));
  // The container switches before lazy children resolve. Require an actual painted panel.
  await expect.poll(async () => (await panel.innerText()).trim().length).toBeGreaterThan(5);
  await expect(page.locator('[data-error-boundary]')).toHaveCount(0);
  return panel;
}
