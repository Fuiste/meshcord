import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

import { validProfileName } from './profile';

export function clientHome() {
  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  const home = process.env.MESHCORD_CLIENT_HOME || join(local, 'meshcord', 'clients', 'default');
  if (!isAbsolute(home)) throw new Error('client home must be an absolute path');
  return home;
}

export function clientProfileDirectory(profile: string) {
  if (typeof profile !== 'string' || !validProfileName(profile))
    throw new Error('invalid station profile name');
  return join(clientHome(), 'profiles', profile);
}
