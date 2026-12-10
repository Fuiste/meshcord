import { Schema } from 'effect';

import { MediaArtifact } from './meshcordMedia/station';
import { AnalyzerMessageEvidence } from './stationAnalyzer';

const nullable = Schema.NullOr(Schema.String);
export const StationConversationRow = Schema.Struct({
  conversation_id: Schema.String,
  radio_id: Schema.String,
  name: Schema.String,
  kind: Schema.optional(Schema.Literals(['channel', 'direct'])),
  peer_key: Schema.optional(nullable),
  peer_type: Schema.optional(Schema.NullOr(Schema.Int)),
  room_role: Schema.optional(Schema.NullOr(Schema.Literals(['readonly', 'readwrite', 'admin']))),
  channel_index: Schema.NullOr(Schema.Int),
  fingerprint: Schema.optional(nullable),
  active: Schema.Boolean,
  preview: nullable,
  last_sequence: Schema.optional(Schema.Int),
  last_message_id: nullable,
  unread_count: Schema.Int,
  muted: Schema.optional(Schema.Boolean),
  last_message_imported: Schema.optional(Schema.Boolean),
  last_message_direction: Schema.optional(Schema.NullOr(Schema.Literals(['inbound', 'outbound']))),
});
const radio = Schema.Struct({
  radio_id: Schema.String,
  device_id: Schema.String,
  name: Schema.String,
});
const device = Schema.Union([
  Schema.Struct({
    device_id: Schema.String,
    radio_id: Schema.optional(nullable),
    transport: Schema.Literal('ble'),
    address: Schema.String,
  }),
  Schema.Struct({
    device_id: Schema.String,
    radio_id: Schema.optional(nullable),
    transport: Schema.optional(Schema.Literal('tcp')),
    host: Schema.String,
    port: Schema.Int,
  }),
  Schema.Struct({
    device_id: Schema.String,
    transport: Schema.Literal('serial'),
    radio_id: Schema.optional(nullable),
    path: Schema.String,
  }),
]);
export const StationSerialPorts = Schema.Struct({
  ports: Schema.Array(
    Schema.Struct({
      path: Schema.String,
      manufacturer: Schema.optional(Schema.String),
      serialNumber: Schema.optional(Schema.String),
      vendorId: Schema.optional(Schema.String),
      productId: Schema.optional(Schema.String),
    }),
  ),
});
export type StationSerialPorts = typeof StationSerialPorts.Type;
export const StationSnapshot = Schema.Struct({
  directory_radios: Schema.optional(Schema.Array(Schema.String)),
  directory_revision: Schema.optional(nullable),
  incident_revision: Schema.optional(Schema.Int),
  node_revision: Schema.optional(Schema.Int),
  api_version: Schema.Literal(1),
  session_id: Schema.optional(Schema.String),
  capabilities: Schema.optional(Schema.Array(Schema.String)),
  cursor: Schema.String,
  conversations: Schema.Array(StationConversationRow),
  unread_groups: Schema.optional(
    Schema.Array(
      Schema.Struct({
        radio_id: Schema.String,
        group_name: Schema.Literals(['channels', 'direct', 'rooms']),
        unread_count: Schema.Int,
      }),
    ),
  ),
  radios: Schema.Array(radio),
  devices: Schema.Array(device),
  next: nullable,
});
export type StationSnapshot = typeof StationSnapshot.Type;
export const StationNegotiation = Schema.Struct({
  api_version: StationSnapshot.fields.api_version,
  capabilities: StationSnapshot.fields.capabilities,
  cursor: StationSnapshot.fields.cursor,
  radios: Schema.Array(Schema.Struct({ radio_id: radio.fields.radio_id })),
});
export type StationNegotiation = typeof StationNegotiation.Type;
export const StationHistory = Schema.Struct({
  photo_attachments: Schema.optional(Schema.Record(Schema.String, MediaArtifact)),
  local_radio_name: Schema.optional(Schema.String),
  reply_owners: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)),
  merged_conversation_ids: Schema.optional(Schema.Array(Schema.String)),
  imported_draft: Schema.optional(Schema.NullOr(Schema.String)),
  messages: Schema.Array(
    Schema.Struct({
      message_id: Schema.String,
      conversation_id: Schema.String,
      sender: Schema.String,
      text: Schema.String,
      channel_scope: Schema.optional(Schema.String),
      observation: Schema.optional(AnalyzerMessageEvidence),
      reception: Schema.optional(
        Schema.Struct({
          snr_db: Schema.optional(Schema.Finite),
          rssi_dbm: Schema.optional(Schema.Finite),
          heard_count: Schema.optional(Schema.Int),
          hops: Schema.optional(Schema.Int),
        }),
      ),
      timestamp: Schema.Finite,
      observed_at: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
      direction: Schema.Literals(['inbound', 'outbound']),
      latest_attempt: Schema.NullOr(
        Schema.Struct({
          state: Schema.String,
          attempt: Schema.Int,
          operation_id: Schema.String,
          updated_at: Schema.optional(Schema.Finite),
        }),
      ),
    }),
  ),
  next: nullable,
});
export type StationHistory = typeof StationHistory.Type;
export const StationSearchResults = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({
      message_id: Schema.String,
      conversation_id: Schema.String,
      conversation_name: Schema.String,
      observation: Schema.optional(AnalyzerMessageEvidence),
      sender: Schema.String,
      text: Schema.String,
      timestamp: Schema.Finite,
      observed_at: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
      direction: Schema.Literals(['inbound', 'outbound']),
    }),
  ),
  next: Schema.NullOr(Schema.String),
});
export type StationSearchHit = (typeof StationSearchResults.Type.messages)[number];
