import { createHash } from 'node:crypto';

import { expect, type Page } from '@playwright/test';

import type { startMeshcoreRadio } from './meshcore-radio';

export async function verifyChannelScope(
  page: Page,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
  cli: (...args: string[]) => Promise<unknown>,
  conversation: string,
) {
  await page.getByRole('button', { name: 'chat', exact: true }).click();
  await page.getByRole('button', { name: /^Alpha(?:,|$)/ }).click();
  const editor = page.getByRole('textbox', { name: 'message Alpha' });
  const remembered = await editor.inputValue();
  await page.getByRole('button', { name: 'change channel send scope' }).click();
  const scope = page.getByLabel('channel send scope', { exact: true });
  await scope.fill('#valley');
  await editor.fill('scoped trail check');
  await page.getByRole('button', { name: 'send', exact: true }).click();
  const onWire = (text: string) =>
    radio.sentScopes[radio.channelSends.findIndex((message) => message.text === text)];
  await expect
    .poll(() => onWire('scoped trail check'))
    .toBe(createHash('sha256').update('#valley').digest('hex').slice(0, 32));
  await cli('chat', 'send', conversation, '--text', 'unscoped trail check', '--scope', 'unscoped');
  await expect.poll(() => onWire('unscoped trail check')).toBe('unscoped');
  const history = (await cli('chat', 'history', conversation)) as {
    messages: { text: string; channel_scope?: string }[];
  };
  expect(history.messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ text: 'scoped trail check', channel_scope: '#valley' }),
      expect.objectContaining({ text: 'unscoped trail check', channel_scope: 'unscoped' }),
    ]),
  );
  await page.getByRole('button', { name: 'map', exact: true }).click();
  await page.getByRole('button', { name: 'chat', exact: true }).click();
  await expect(scope).toHaveValue('#valley');
  await scope.fill('');
  await editor.fill(remembered);
}
