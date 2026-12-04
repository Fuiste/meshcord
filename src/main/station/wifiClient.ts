import { Schema } from 'effect';

import { WifiCredential } from '../../shared/stationWifi';
import { stationQuery } from './clientApi';

export async function requestWifi(profile: string, radio: string, signal?: AbortSignal) {
  if (!/^[a-f0-9]{64}$/.test(radio)) throw new Error('select one full radio key');
  const result: unknown = await stationQuery(profile, '/v1/radios/' + radio + '/wifi-credential', {
    method: 'POST',
    body: JSON.stringify({ confirm: true }),
    signal,
  });
  if (!Schema.is(WifiCredential)(result)) throw new Error('invalid wi-fi credential response');
  return result.value;
}
