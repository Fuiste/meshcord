import { expect, it } from 'vitest';

import { reportDraft } from '../../shared/mecp/reportDraft';
import { planCli } from './cliPlan';

it('previews a report offline and rejects ambiguous details or an oversized radio packet', () => {
  const report = reportDraft(3, ['D01'], 'exercise at shelter');
  expect(report).toMatchObject({ text: 'MECP/3/D01 exercise at shelter', error: undefined });
  expect(
    planCli(
      ['incident', 'compose', '3', 'D01', '--text', 'exercise at shelter', '--json'],
      () => 'fixture',
    ),
  ).toMatchObject({ action: 'report-draft', report });
  expect(reportDraft(3, ['M01'], 'D01 exercise').error).toBeTruthy();
  expect(reportDraft(3, ['D01', 'D01'], '').error).toBeTruthy();
  expect(reportDraft(3, ['Z99'], '').error).toBeTruthy();
  expect(reportDraft(3, ['D01'], 'é'.repeat(71), 140).error).toMatch(/limit/);
  expect(() => planCli(['incident', 'compose', '3', 'ZZZ'], () => 'fixture')).toThrow();
});
