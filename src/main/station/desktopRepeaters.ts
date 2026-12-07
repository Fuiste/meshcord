import { Option, Schema } from 'effect';

import {
  repeaterCommandEndpoint,
  repeaterReceiptEndpoint,
} from '../../shared/stationNodeEndpoints';
import { NodePaths } from '../../shared/stationPaths';
import { type RepeaterDesktopApi } from '../../shared/stationRepeater';
import { stationQuery } from './clientApi';
import { loginWithRepeaterCredential } from './repeaterClientLogin';
import { repeaterClientVault } from './repeaterClientVault';

const key = /^[a-f0-9]{64}$/;
export const desktopRepeaters = (profilePath: (profile: string) => string): RepeaterDesktopApi => ({
  repeaterSavedRoles(profile, radio, peer) {
    return repeaterClientVault(profile).roles(radio, peer);
  },
  repeaterForgetPassword(profile, radio, peer, role) {
    return repeaterClientVault(profile).forget(radio, peer, role);
  },
  repeaterCredentialLogin(profile, radio, peer, options) {
    return loginWithRepeaterCredential(profile, profilePath(profile), radio, peer, options);
  },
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
    return repeaterReceiptEndpoint.decode(
      await stationQuery(profilePath(profile), repeaterReceiptEndpoint.url({ id })),
    );
  },
  async repeaterAction(profile, input, password) {
    const command = Schema.decodeUnknownOption(repeaterCommandEndpoint.body)(input, {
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
    Schema.decodeUnknownSync(repeaterCommandEndpoint.result)(
      await stationQuery(profilePath(profile), repeaterCommandEndpoint.path, {
        method: 'POST',
        body: JSON.stringify(c),
      }),
    );
  },
});
