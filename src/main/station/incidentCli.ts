import { reportDraft } from '../../shared/mecp/reportDraft';
import type { IncidentCommand } from '../../shared/stationIncidents';
import { CliUsageError } from './cliExit';

export const incidentUsage = `  meshcord incident compose <severity 0-3> <codes joined by commas> [--text <details>]
  meshcord incident list|closed [--before <sequence>]
  meshcord incident show <id> [--before <event-sequence>]
  meshcord incident note <id> --text <note>
  meshcord incident resolve|reopen <id> --revision <n>
  meshcord incident ack|cancel-beacon <id>`;
type Plan =
  | { action: 'report-draft'; report: ReturnType<typeof reportDraft> }
  | { action: 'scoped-query'; path: (radio: string) => string }
  | { action: 'mutate'; needsRadio: true; command: (radio: string) => IncidentCommand };
export function planIncident(
  verb: string,
  args: string[],
  flags: Readonly<Record<string, string | boolean | undefined>>,
  command_id: string,
): Plan {
  const fail = (): never => {
    throw new CliUsageError('invalid incident arguments; use meshcord --help');
  };
  if (verb === 'compose') {
    if (
      args.length !== 2 ||
      !/^[0-3]$/.test(args[0]) ||
      Object.keys(flags).some((key) => !['profile', 'json', 'text'].includes(key))
    )
      return fail();
    const report = reportDraft(
      Number(args[0]),
      args[1].toUpperCase().split(','),
      String(flags.text ?? ''),
    );
    if (report.error) throw new CliUsageError(report.error);
    return { action: 'report-draft', report };
  }
  const incident_id = args[0],
    listing = verb === 'list' || verb === 'closed',
    read = listing || verb === 'show';
  if (args.length !== (listing ? 0 : 1) || (!listing && !/^[\w.:-]{1,128}$/.test(incident_id)))
    return fail();
  const allowed = [
    'profile',
    'radio',
    'json',
    'help',
    ...(read ? ['before'] : ['command-id']),
    ...(verb === 'note' ? ['text'] : []),
    ...(['resolve', 'reopen'].includes(verb) ? ['revision'] : []),
  ];
  if (Object.keys(flags).some((k) => !allowed.includes(k))) return fail();
  const positive = (s: unknown) => {
    if (typeof s !== 'string' || !/^\d+$/.test(s) || !Number.isSafeInteger(+s) || +s < 1)
      return fail();
    return +s;
  };
  if (read) {
    const params = new URLSearchParams();
    if (verb === 'closed') params.set('closed', 'true');
    if (flags.before !== undefined) params.set('before', String(positive(flags.before)));
    return {
      action: 'scoped-query',
      path: (radio) =>
        '/v1/incidents/' +
        radio +
        (listing ? '' : '/' + incident_id) +
        (params.size ? '?' + params.toString() : ''),
    };
  }
  if (verb === 'note') {
    const text = flags.text;
    if (typeof text !== 'string' || !text.trim()) return fail();
    return {
      action: 'mutate',
      needsRadio: true,
      command: (radio_id) => ({ kind: 'incident.note', command_id, radio_id, incident_id, text }),
    };
  }
  if (verb === 'resolve' || verb === 'reopen') {
    const expected_revision = positive(flags.revision);
    return {
      action: 'mutate',
      needsRadio: true,
      command: (radio_id) => ({
        kind: 'incident.state',
        command_id,
        radio_id,
        incident_id,
        expected_revision,
        status: verb === 'resolve' ? 'resolved' : 'open',
      }),
    };
  }
  if (verb !== 'ack' && verb !== 'cancel-beacon') return fail();
  return {
    action: 'mutate',
    needsRadio: true,
    command: (radio_id) => ({
      kind: 'incident.respond',
      command_id,
      radio_id,
      incident_id,
      response: verb === 'ack' ? 'ack' : 'cancel',
    }),
  };
}
