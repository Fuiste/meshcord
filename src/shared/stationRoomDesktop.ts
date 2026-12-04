import type { RoomCommand } from './stationRooms';
import type { RoomDirectory, RoomOperation } from './stationRoomWire';

export { RoomDirectory, RoomOperation } from './stationRoomWire';

export interface RoomDesktopApi {
  roomHosts(profile: string, radio: string, after?: string): Promise<RoomDirectory>;
  roomOperation(profile: string, id: string): Promise<RoomOperation | null>;
  roomAction(profile: string, command: RoomCommand, password?: string): Promise<void>;
}
