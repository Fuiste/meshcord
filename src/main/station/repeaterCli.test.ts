import { expect, it } from 'vitest';

import { planCli } from './cliPlan';

const radio = 'ab'.repeat(32);
const peer = 'cd'.repeat(32);
const plan = (verb: string, ...flags: string[]) =>
  planCli(['repeater', verb, peer, ...flags], () => 'fixture-command');

it('keeps one-time login on the existing command path and saved logins on the client', () => {
  const manual = plan('login', '--password-stdin', '--command-id', 'retry');
  if (manual.action !== 'mutate') throw new Error('expected one-time login');
  expect(manual.passwordStdin).toBe(true);
  expect(manual.command(radio)).toEqual({
    kind: 'repeater.login',
    radio_id: radio,
    peer_key: peer,
    command_id: 'retry',
  });
  expect(plan('login', '--remember', '--password-stdin')).toMatchObject({
    action: 'repeater-credential-login',
    credential: { mode: 'remember' },
  });
  for (const role of ['admin', 'guest']) {
    expect(plan('login', '--saved', '--role', role)).toMatchObject({
      action: 'repeater-credential-login',
      credential: { mode: 'saved', role },
    });
    expect(plan('forget', '--radio', radio, '--role', role)).toMatchObject({
      action: 'repeater-credentials',
      peer,
      targetRadio: radio,
      forgetRole: role,
    });
  }
});

it('rejects ambiguous inputs, replay ids, and unscoped local deletion', () => {
  for (const flags of [
    ['--remember'],
    ['--saved'],
    ['--role', 'admin'],
    ['--saved', '--role', 'owner'],
    ['--saved', '--remember', '--role', 'admin'],
    ['--saved', '--password-stdin', '--role', 'guest'],
    ['--saved', '--role', 'guest', '--command-id', 'retry'],
    ['--remember', '--password-stdin', '--command-id', 'retry'],
  ])
    expect(() => plan('login', ...flags)).toThrow();
  expect(() => plan('forget', '--role', 'guest')).toThrow();
  expect(() => plan('forget', '--radio', radio)).toThrow();
  expect(() => plan('saved')).toThrow();
});
