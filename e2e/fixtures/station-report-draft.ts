import { expect, type Page } from '@playwright/test';

import type { startMeshcoreRadio } from './meshcore-radio';

/** Compare the actual CLI encoder, desktop preview, restored draft and radio wire. */
export async function verifyReportDraft(
  page: Page,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
  cli: (...args: string[]) => Promise<unknown>,
) {
  const editor = page.getByRole('textbox', { name: 'message Alpha' });
  const previous = await editor.inputValue();
  const sends = radio.channelSends.length;
  const details = 'exercise at the south shelter';
  const expected = (await cli('incident', 'compose', '3', 'D01', '--text', details)) as {
    text: string;
  };
  expect(expected.text).toContain('D01');
  const panel = page.locator('.report-composer');
  await panel.getByLabel('compose incident report').click();
  await expect(panel.getByLabel('severity')).toHaveValue('3');
  await expect(panel.getByLabel('details')).toHaveValue(previous);
  await panel.getByLabel('details').fill(details);
  await panel.getByLabel('report code').selectOption('D01');
  await expect(panel.locator('output')).toHaveText(expected.text);
  await panel.getByRole('button', { name: 'use report as draft' }).click();
  await expect(editor).toHaveValue(expected.text);
  await page.getByRole('button', { name: 'map', exact: true }).click();
  await page.getByRole('button', { name: 'chat', exact: true }).click();
  await expect(editor).toHaveValue(expected.text);
  await editor.fill(previous);
  expect(radio.channelSends).toHaveLength(sends);
}
