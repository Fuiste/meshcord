import { Schema } from 'effect';

const id = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/u));
const radio = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/u));
const common = { command_id: id, radio_id: radio, incident_id: id };
const note = Schema.NonEmptyString.check(Schema.isMaxLength(1000));
export const IncidentCommand = Schema.Union([
  Schema.Struct({ ...common, kind: Schema.Literal('incident.note'), text: note }),
  Schema.Struct({
    ...common,
    kind: Schema.Literal('incident.state'),
    status: Schema.Literals(['open', 'resolved']),
    expected_revision: Schema.Int.check(Schema.isGreaterThan(0)),
  }),
  Schema.Struct({
    ...common,
    kind: Schema.Literal('incident.respond'),
    response: Schema.Literals(['ack', 'cancel']),
  }),
]);
export type IncidentCommand = typeof IncidentCommand.Type;
export const IncidentRow = Schema.Struct({
  seq: Schema.Int,
  incident_id: id,
  radio_id: radio,
  conversation_id: id,
  sender: Schema.String,
  own: Schema.Boolean,
  severity: Schema.Int,
  codes: Schema.Array(Schema.String),
  detail: Schema.String,
  reference: Schema.NullOr(Schema.String),
  drill: Schema.Boolean,
  beacon: Schema.Boolean,
  status: Schema.Literals(['open', 'resolved']),
  latitude: Schema.NullOr(Schema.Finite),
  longitude: Schema.NullOr(Schema.Finite),
  first_seen: Schema.Finite,
  last_seen: Schema.Finite,
  revision: Schema.Int,
  reports: Schema.Int,
  heard_acks: Schema.Int,
});
export type IncidentRow = typeof IncidentRow.Type;
export const IncidentPage = Schema.Struct({
  incidents: Schema.Array(IncidentRow),
  next: Schema.NullOr(Schema.Int),
});
export const IncidentTimeline = Schema.Struct({
  incident: IncidentRow,
  events: Schema.Array(
    Schema.Struct({
      seq: Schema.Int,
      at: Schema.Finite,
      kind: Schema.String,
      detail: Schema.String,
      message_id: Schema.NullOr(Schema.String),
    }),
  ),
  next: Schema.NullOr(Schema.Int),
});
export interface IncidentDesktopApi {
  incidents(
    profile: string,
    radio: string,
    closed: boolean,
    before?: number,
  ): Promise<typeof IncidentPage.Type>;
  incident(
    profile: string,
    radio: string,
    id: string,
    before?: number,
  ): Promise<typeof IncidentTimeline.Type>;
}
