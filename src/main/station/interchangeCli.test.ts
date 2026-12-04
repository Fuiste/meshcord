import { expect, it } from 'vitest';

import { planCli } from './cliPlan';

it('routes incident export to the local file writer and keeps incident show on the station', () => {
  const radio = 'ab'.repeat(32);
  const id = 'incident-42';
  const command = (args: string[]) =>
    planCli(['incident', ...args, '--radio', radio], () => 'request-1');
  expect(command(['export', id, 'report.json'])).toMatchObject({
    action: 'export-selection',
    kind: 'incident',
    id,
    file: 'report.json',
    radio,
  });
  expect(command(['show', id])).toMatchObject({ action: 'scoped-query', radio });
});
