import type { StationRetryCommand, StationSendCommand } from '../../shared/stationContract';
import type { MessageReception } from './messageReception';

export type StoreCommand = StationSendCommand | StationRetryCommand;
export type StoreErrorCode =
  'not_found' | 'conflict' | 'resync_required' | 'invalid_input' | 'busy' | 'denied';

export class StationStoreError extends Error {
  readonly code: StoreErrorCode;
  constructor(code: StoreErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export interface ChannelInput {
  radio_id: string;
  channel_index: number;
  fingerprint: string;
  legacy_key?: string;
  name: string;
}

export type StationDevice =
  | { device_id: string; transport?: 'tcp'; host: string; port: number }
  | { device_id: string; transport: 'serial'; path: string }
  | { device_id: string; transport: 'ble'; address: string };

export type StoredDevice = StationDevice & { radio_id: string | null };

interface ConversationSummary {
  radio_id: string;
  name: string;
  conversation_id: string;
  unread_count: number;
  muted: boolean;
  last_message_imported: boolean;
  last_message_direction: 'inbound' | 'outbound' | null;
  last_message_id: string | null;
  preview: string | null;
  active: boolean;
}

export type StationChannel = ConversationSummary &
  Omit<ChannelInput, 'legacy_key'> & { kind: 'channel'; peer_key: null };
export type StationDirect = ConversationSummary & {
  kind: 'direct';
  channel_index: null;
  fingerprint: null;
  peer_key: string;
  peer_type: number;
};
export type StationConversation = StationChannel | StationDirect;

export interface InboundMessage {
  observed_at?: number;
  group_digest?: string;
  reception?: MessageReception;
  conversation_id: string;
  frame_id: string;
  sender: string;
  text: string;
  /** Companion time in Unix milliseconds. Ordering uses local sequence. */
  timestamp: number;
}

export interface UnresolvedDirectInput {
  observed_at?: number;
  reception?: MessageReception;
  radio_id: string;
  peer_prefix: string;
  sender_prefix?: string;
  text: string;
  text_type: number;
  timestamp: number;
  frame_id: string;
}

export interface UnresolvedDirectMessage extends Omit<UnresolvedDirectInput, 'observed_at'> {
  message_id: string;
  observed_at: number | null;
}

export interface StationMessage {
  message_id: string;
  conversation_id: string;
  sender: string;
  text: string;
  timestamp: number;
  observed_at: number | null;
  direction: 'inbound' | 'outbound';
}

export type OperationState =
  | 'accepted'
  | 'dispatching'
  | 'listening'
  | 'quiet'
  | 'heard'
  | 'incomplete'
  | 'outcome_unknown'
  | 'awaiting_ack'
  | 'acknowledged'
  | 'ack_timeout'
  | 'failed';

export interface StationOperation {
  operation_id: string;
  command_id: string;
  radio_id: string;
  conversation_id: string;
  message_id: string;
  attempt: number;
  state: OperationState;
  updated_at: number;
  direct_receipt?: {
    code: number;
    timeout_ms: number;
    round_trip_ms: number | null;
    observed_at: number | null;
  };
}

interface DispatchBase {
  operation_id: string;
  message_id: string;
  attempt: number;
  radio_id: string;
  conversation_id: string;
  text: string;
}
export type DispatchEnvelope = DispatchBase &
  (
    | { kind: 'channel'; channel_index: number; fingerprint: string; channel_scope?: string }
    | { kind: 'direct'; peer_key: string }
  );

export type { StationEvent } from '../../shared/stationEvents';

export interface StoreOptions {
  /** Injectable for deterministic observation and recovery tests. */
  now?: () => number;
  maxEvents?: number;
}
