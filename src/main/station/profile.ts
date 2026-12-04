import { homedir } from 'node:os';
import path from 'node:path';

/** Keep station profiles separate from the previous Electron-owned database. */
export function validProfileName(profile: string) {
  return (
    /^[a-z0-9][a-z0-9_-]{0,63}$/.test(profile) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(profile)
  );
}

export function stationDirectory(profile: string, env = process.env): string {
  if (!validProfileName(profile)) throw new Error('invalid station profile name');
  const override = env.MESHCORD_STATION_HOME;
  if (override && !path.isAbsolute(override))
    throw new Error('station home must be an absolute path');
  const platformRoot =
    process.platform === 'win32'
      ? env.LOCALAPPDATA || path.join(homedir(), 'AppData', 'Local')
      : process.platform === 'darwin'
        ? path.join(homedir(), 'Library', 'Application Support')
        : env.XDG_STATE_HOME || path.join(homedir(), '.local', 'state');
  return path.join(override || path.join(platformRoot, 'meshcord', 'stations'), profile);
}
