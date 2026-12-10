import { Option, Schema } from 'effect';

import { type RoomDesktopApi, RoomDirectory, RoomOperation } from '../../shared/stationRoomDesktop';
import { RoomCommand, RoomCredential } from '../../shared/stationRooms';
import { stationQuery, StationRemoteError } from './clientApi';
import { roomClientCredential } from './roomClientCredentials';

export const desktopRooms = (profilePath: (profile: string) => string): RoomDesktopApi => ({
  roomClientCredential(profile, radio, peer, action) {
    return roomClientCredential(profile, profilePath(profile), radio, peer, action);
  },
  async roomHosts(profile, radio, after) {
    if (!/^[a-f0-9]{64}$/.test(radio) || (after !== undefined && !/^[a-f0-9]{64}$/.test(after)))
      throw new Error('invalid room directory scope');
    const query = new URLSearchParams({ radio });
    if (after) query.set('after', after);
    return Schema.decodeUnknownSync(RoomDirectory)(
      await stationQuery(profilePath(profile), '/v1/rooms?' + query.toString()),
    );
  },
  async roomOperation(profile, id) {
    if (typeof id !== 'string' || !/^[-\w.:]{1,128}$/.test(id))
      throw new Error('invalid room operation');
    try {
      return Schema.decodeUnknownSync(RoomOperation)(
        await stationQuery(profilePath(profile), '/v1/rooms/operations/' + encodeURIComponent(id)),
      );
    } catch (cause) {
      if (cause instanceof StationRemoteError && cause.code === 'not_found') return null;
      throw cause;
    }
  },
  async roomAction(profile, input, password) {
    const cmd = Schema.decodeUnknownOption(RoomCommand)(input, { onExcessProperty: 'error' });
    if (Option.isNone(cmd)) throw new Error('invalid room operation');
    const directory = profilePath(profile);
    if (cmd.value.kind === 'room.login' && cmd.value.credential_mode !== 'saved') {
      const { command_id, radio_id, peer_key } = cmd.value;
      const secret = Schema.decodeUnknownOption(RoomCredential)({
        command_id,
        radio_id,
        peer_key,
        password,
      });
      if (
        Option.isNone(secret) ||
        Buffer.byteLength(secret.value.password) > 15 ||
        secret.value.password.includes('\0')
      )
        throw new Error('password must fit 15 utf-8 bytes');
      await stationQuery(directory, '/v1/rooms/credentials', {
        method: 'POST',
        body: JSON.stringify(secret.value),
      });
    }
    await stationQuery(directory, '/v1/commands', {
      method: 'POST',
      body: JSON.stringify(cmd.value),
    });
  },
});
