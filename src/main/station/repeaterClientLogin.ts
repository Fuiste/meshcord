import { Option, Schema } from 'effect';

import {
  RepeaterCredentialLogin,
  type RepeaterCredentialLoginResult,
} from '../../shared/stationRepeater';
import { confirmHostLogin } from './hostClientLogin';
import { repeaterClientVault, validateRepeaterKeys } from './repeaterClientVault';

export async function loginWithRepeaterCredential(
  profile: string,
  stationDirectory: string,
  radio: string,
  peer: string,
  input: RepeaterCredentialLogin,
  signal?: AbortSignal,
): Promise<RepeaterCredentialLoginResult> {
  validateRepeaterKeys(radio, peer);
  const options = Schema.decodeUnknownOption(RepeaterCredentialLogin)(input, {
    onExcessProperty: 'error',
  });
  if (Option.isNone(options)) throw new Error('invalid repeater login options');
  const vault = repeaterClientVault(profile);
  const secret =
    input.mode === 'saved'
      ? await vault.read(radio, peer, input.role)
      : Buffer.from(input.password, 'utf8');
  try {
    if (!secret.length || secret.length > 15 || secret.includes(0))
      throw new Error('a saved repeater password must fit 1–15 utf-8 bytes');
    const result = await confirmHostLogin(
      stationDirectory,
      { area: 'repeaters', radio, peer, secret },
      signal,
    );
    if (input.mode === 'saved') return result;
    const role = result.role === 'admin' ? 'admin' : 'guest';
    try {
      await vault.save(radio, peer, role, secret);
      return { ...result, remembered: true };
    } catch {
      // catch-no-log-ok The client reports a storage failure separately from remote login.
      return { ...result, remembered: false };
    }
  } finally {
    secret.fill(0);
  }
}
