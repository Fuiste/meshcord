import { Schema } from 'effect';

import { CommandId, type CommandReceipt, type StationCommand } from './stationContract';

export const ClientIntent = Schema.Struct({
  command_id: CommandId,
  kind: Schema.String.check(Schema.isPattern(/^[a-z]+\.[a-z_]+$/u)),
  radio_id: Schema.optional(Schema.String),
  target: Schema.String,
});
export type ClientIntent = typeof ClientIntent.Type;
export interface PendingCommand {
  readonly intent: ClientIntent;
  readonly receipt: CommandReceipt | null;
}

/** Scope by user action and public destination. Command bodies and secrets stay out of the journal. */
export function clientIntent(command: StationCommand): ClientIntent | undefined {
  const { kind, command_id } = command;
  switch (kind) {
    // These local projections can safely be requested again. Reads are on the chat hot path.
    case 'chat.read':
    case 'chat.mute':
    case 'chat.open_direct':
      return undefined;
    case 'radio.connect':
      return { command_id, kind, target: command.device_id };
    case 'analyzer.save':
      return { command_id, kind, radio_id: command.radio_id, target: command.source_id };
    case 'analyzer.remove':
      return { command_id, kind, target: command.source_id };
    case 'chat.send':
    case 'media.publish':
    case 'media.auto_download':
      return { command_id, kind, radio_id: command.radio_id, target: command.conversation_id };
    case 'chat.retry':
      return { command_id, kind, radio_id: command.radio_id, target: command.message_id };
    case 'board.enroll':
    case 'board.fetch':
    case 'board.create':
    case 'board.reply':
    case 'board.retry':
      return { command_id, kind, radio_id: command.radio_id, target: command.host_key };
    case 'media.fetch':
      return { command_id, kind, radio_id: command.radio_id, target: command.artifact_id };
    default: {
      const radio_id = 'radio_id' in command ? command.radio_id : undefined;
      return {
        command_id,
        kind,
        radio_id,
        target: 'peer_key' in command ? command.peer_key : (radio_id ?? 'station'),
      };
    }
  }
}
