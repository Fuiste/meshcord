import { Option, Schema } from 'effect';

import { NodePaths } from '../../shared/stationPaths';
import {
  RepeaterCommand,
  type RepeaterDesktopApi,
  RepeaterOperation,
} from '../../shared/stationRepeater';
import { stationQuery } from './clientApi';

const key = /^[a-f0-9]{64}$/;
export const desktopRepeaters = (profilePath: (profile: string) => string): RepeaterDesktopApi => ({
  async nodePaths(profile, radio, peer) {
    if (!key.test(radio) || !key.test(peer)) throw new Error('invalid repeater identity');
    return Schema.decodeUnknownSync(NodePaths)(
      await stationQuery(profilePath(profile), '/v1/repeaters/' + radio + '/' + peer + '/paths'),
    );
  },
  async repeaterRole(profile, radio, peer) {
    if (!key.test(radio) || !key.test(peer)) throw new Error('invalid repeater identity');
    const value = await stationQuery<{ role: unknown }>(
      profilePath(profile),
      '/v1/repeaters/' + radio + '/' + peer + '/role',
    );
    return typeof value.role === 'string' ? value.role : null;
  },
  async repeaterOperation(profile, id) {
    if (!/^[-\w.:]{1,128}$/.test(id)) throw new Error('invalid repeater operation');
    return Schema.decodeUnknownSync(RepeaterOperation)(
      await stationQuery(profilePath(profile), '/v1/repeaters/operations/' + id),
    );
  },
  async repeaterAction(profile, input, password) {
    const command = Schema.decodeUnknownOption(RepeaterCommand)(input, {
      onExcessProperty: 'error',
    });
    if (Option.isNone(command)) throw new Error('invalid repeater command');
    const c = command.value;
    if (c.kind === 'repeater.login') {
      if (
        typeof password !== 'string' ||
        Buffer.byteLength(password) > 15 ||
        password.includes('\0')
      )
        throw new Error('invalid repeater password');
      await stationQuery(profilePath(profile), '/v1/repeaters/credentials', {
        method: 'POST',
        body: JSON.stringify({
          command_id: c.command_id,
          radio_id: c.radio_id,
          peer_key: c.peer_key,
          password,
        }),
      });
    }
    await stationQuery(profilePath(profile), '/v1/commands', {
      method: 'POST',
      body: JSON.stringify(c),
    });
  },
});
