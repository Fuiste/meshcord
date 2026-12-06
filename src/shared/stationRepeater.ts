import { Schema } from 'effect';

import type { NodePaths } from './stationPaths';

const id = Schema.String.check(Schema.isPattern(/^[-a-zA-Z0-9_.:]{1,128}$/u));
const key = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const target = { command_id: id, radio_id: key, peer_key: key };
export const maintenanceKinds = [
  'repeater.advert',
  'repeater.sync_clock',
  'repeater.reboot',
  'repeater.access_list',
] as const;
export type RepeaterMaintenanceKind = (typeof maintenanceKinds)[number];
export const repeaterFields = [
  'name',
  'flood.max',
  'loop.detect',
  'ver',
  'radio',
  'tx',
  'repeat',
  'neighbors',
] as const;
export const RepeaterCommand = Schema.Union([
  Schema.Struct({
    ...target,
    kind: Schema.Literals([
      'repeater.login',
      'repeater.logout',
      'repeater.status',
      'repeater.telemetry',
      'repeater.regions',
      'repeater.discover',
      'repeater.trace',
      'node.telemetry',
      ...maintenanceKinds,
    ]),
  }),
  Schema.Struct({
    ...target,
    kind: Schema.Literal('repeater.get'),
    field: Schema.Literals(repeaterFields),
  }),
  Schema.Struct({
    ...target,
    kind: Schema.Literal('repeater.set'),
    field: Schema.Literals(['name', 'flood.max', 'loop.detect']),
    value: Schema.NonEmptyString.check(Schema.isMaxLength(30), Schema.isPattern(/^[^|\p{Cc}]+$/u)),
    expected_revision: key,
  }),
]);
export type RepeaterCommand = typeof RepeaterCommand.Type;
export const RepeaterOperation = Schema.Struct({
  operation_id: id,
  state: Schema.Literals(['pending', 'complete', 'failed']),
  result: Schema.NullOr(Schema.Json),
  code: Schema.NullOr(Schema.String),
  message: Schema.NullOr(Schema.String),
});
export type RepeaterOperation = typeof RepeaterOperation.Type;
export interface RepeaterDesktopApi {
  nodePaths(profile: string, radio: string, peer: string): Promise<NodePaths>;
  repeaterAction(profile: string, cmd: RepeaterCommand, password?: string): Promise<void>;
  repeaterOperation(profile: string, id: string): Promise<RepeaterOperation>;
  repeaterRole(profile: string, radio: string, peer: string): Promise<string | null>;
}
