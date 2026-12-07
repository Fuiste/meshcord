import { Schema } from 'effect';

import { CommandId } from './stationContract';
import type { RoomCommand } from './stationRooms';
import type { RoomDirectory, RoomOperation } from './stationRoomWire';

export { RoomDirectory, RoomOperation } from './stationRoomWire';

export const RoomClientAction = Schema.Union([
  Schema.Struct({ kind: Schema.Literals(['status', 'forget', 'migrate']) }),
  Schema.Struct({ kind: Schema.Literal('saved'), command_id: Schema.optional(CommandId) }),
  Schema.Struct({
    kind: Schema.Literal('remember'),
    password: Schema.String.check(Schema.isMaxLength(15)),
    command_id: Schema.optional(CommandId),
  }),
]);
export type RoomClientAction = typeof RoomClientAction.Type;
export interface RoomClientResult {
  readonly saved: boolean;
  readonly operation_id?: string;
  readonly role?: 'readonly' | 'readwrite' | 'admin';
}

export interface RoomDesktopApi {
  roomHosts(profile: string, radio: string, after?: string): Promise<RoomDirectory>;
  roomOperation(profile: string, id: string): Promise<RoomOperation | null>;
  roomClientCredential(
    profile: string,
    radio: string,
    peer: string,
    action: RoomClientAction,
  ): Promise<RoomClientResult>;
  roomAction(profile: string, command: RoomCommand, password?: string): Promise<void>;
}
