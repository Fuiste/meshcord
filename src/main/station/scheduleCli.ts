import { open } from 'node:fs/promises';

import { Schema } from 'effect';

import { BroadcastDefinition, type ScheduleCommand } from '../../shared/stationSchedules';

type Flags = Readonly<Record<string, string | boolean | undefined>>;
export interface ScheduleFilePlan {
  action: 'schedule-file';
  path: string;
  slot: number;
  expect: number;
}
type Plan =
  | ScheduleFilePlan
  | { action: 'query'; path: string }
  | { action: 'scoped-query'; path: (radio: string) => string }
  | { action: 'mutate'; needsRadio: false; command: () => ScheduleCommand };
export const scheduleUsage = `  meshcord schedule list
  meshcord schedule targets [--radio <key>] [--after <cursor>]
  meshcord schedule history <slot>
  meshcord schedule save <slot> <definition.json> --expect <revision>
  meshcord schedule clear|run-now <slot> --expect <revision>
  meshcord schedule switch on|off --expect <revision>`;

export function planSchedule(verb: string, args: string[], flags: Flags, command_id: string): Plan {
  const count: Record<string, number> = {
    list: 0,
    targets: 0,
    history: 1,
    save: 2,
    clear: 1,
    'run-now': 1,
    switch: 1,
  };
  if (!Object.hasOwn(count, verb) || args.length !== count[verb])
    throw new Error('invalid schedule command arguments');
  const mutating = ['save', 'clear', 'run-now', 'switch'].includes(verb);
  const allowed = [
    'profile',
    'json',
    ...(verb === 'targets' ? ['radio', 'after'] : []),
    ...(mutating ? ['expect', 'command-id'] : []),
  ];
  if (Object.keys(flags).some((key) => !allowed.includes(key)))
    throw new Error('unsupported flag for schedule ' + verb);
  if (verb === 'list') return { action: 'query', path: '/v1/schedules' };
  if (verb === 'targets') {
    const after = flags.after;
    if (
      after !== undefined &&
      (typeof after !== 'string' || !/^(channel|room):[0-9a-f]{64}$/.test(after))
    )
      throw new Error('invalid schedule target cursor');
    return {
      action: 'scoped-query',
      path: (radio) =>
        '/v1/schedules/targets?' +
        new URLSearchParams(after ? { radio, after } : { radio }).toString(),
    };
  }
  const expect = Number(flags.expect);
  if (
    mutating &&
    (typeof flags.expect !== 'string' ||
      !/^\d+$/.test(flags.expect) ||
      !Number.isSafeInteger(expect))
  )
    throw new Error('supply the current revision with --expect');
  if (verb === 'switch') {
    if (!['on', 'off'].includes(args[0])) throw new Error('choose switch on or off');
    return {
      action: 'mutate',
      needsRadio: false,
      command: () => ({ kind: 'schedule.master', command_id, expect, enabled: args[0] === 'on' }),
    };
  }
  const slot = Number(args[0]);
  if (!/^(1[0-2]|[1-9])$/.test(args[0])) throw new Error('slot must be 1 through 12');
  if (verb === 'history')
    return { action: 'query', path: '/v1/schedules/' + String(slot) + '/runs' };
  if (verb === 'save') return { action: 'schedule-file', slot, expect, path: args[1] };
  return {
    action: 'mutate',
    needsRadio: false,
    command: () => ({
      command_id,
      slot,
      expect,
      kind: verb === 'clear' ? 'schedule.clear' : 'schedule.run_now',
    }),
  };
}
export async function readScheduleDefinition(path: string) {
  const file = await open(path, 'r');
  try {
    if (!(await file.stat()).isFile())
      throw new Error('expected a regular schedule definition file');
    const buffer = Buffer.alloc(16385);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length >= buffer.length) throw new Error('schedule definition exceeds 16 kib');
    return Schema.decodeUnknownSync(BroadcastDefinition)(
      JSON.parse(buffer.toString('utf8', 0, length)),
      { onExcessProperty: 'error' },
    );
  } finally {
    await file.close();
  }
}
