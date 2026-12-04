import type { StationRetryCommand, StationSendCommand } from '../../shared/stationContract';

export type StoreCommand = StationSendCommand | StationRetryCommand;
export type StoreErrorCode =
  'not_found' | 'conflict' | 'resync_required' | 'invalid_input' | 'busy';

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
  name: string;
}

export type StationDevice =
  | { device_id: string; transport?: 'tcp'; host: string; port: number }
  | { device_id: string; transport: 'serial'; path: string };

export type StoredDevice = StationDevice & { radio_id: string | null };

export interface StationConversation extends ChannelInput {
  conversation_id: string;
  unread_count: number;
  last_message_id: string | null;
  preview: string | null;
  active: boolean;
}

export interface InboundMessage {
  conversation_id: string;
  frame_id: string;
  sender: string;
  text: string;
  /** Companion time in Unix milliseconds. Ordering uses local sequence. */
  timestamp: number;
}

export interface UnresolvedDirectInput {
  radio_id: string;
  peer_prefix: string;
  sender_prefix?: string;
  text: string;
  text_type: number;
  timestamp: number;
  frame_id: string;
}

export interface UnresolvedDirectMessage extends UnresolvedDirectInput {
  message_id: string;
}

export interface StationMessage {
  message_id: string;
  conversation_id: string;
  sender: string;
  text: string;
  timestamp: number;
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
}

export interface DispatchEnvelope {
  operation_id: string;
  message_id: string;
  attempt: number;
  radio_id: string;
  conversation_id: string;
  channel_index: number;
  fingerprint: string;
  text: string;
}

export interface StationEvent {
  cursor: string;
  kind:
    | 'conversation.updated'
    | 'message.created'
    | 'operation.updated'
    | 'station.updated'
    | 'direct.unresolved';
  radio_id: string | null;
  conversation_id: string | null;
  entity_id: string;
}

export interface StoreOptions {
  /** Injectable for deterministic observation and recovery tests. */
  now?: () => number;
  maxEvents?: number;
}
