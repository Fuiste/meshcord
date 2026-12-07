import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, toNamespacedPath } from 'node:path';

import { Schema } from 'effect';

import { CommandId } from '../../shared/stationContract';
import { ClientIntent } from '../../shared/stationIntent';

import { clientHome } from './clientProfile';

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const decode = Schema.decodeUnknownSync(ClientIntent);
const isMissing = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

export interface IntentJournal {
  pending(): Promise<ClientIntent[]>;
  remember(intent: ClientIntent): Promise<boolean>;
  forget(id: string): Promise<void>;
}

export function clientIntentJournal(station: string, client: 'desktop' | 'cli'): IntentJournal {
  const home = clientHome();
  const stationPath = resolve(station);
  const scope = digest(process.platform === 'win32' ? stationPath.toLowerCase() : stationPath);
  const directory = toNamespacedPath(join(home, 'pending-commands', scope, client));
  const file = (id: string) =>
    join(directory, digest(Schema.decodeUnknownSync(CommandId)(id)) + '.json');
  return {
    async pending() {
      const files = await readdir(directory).catch((error: unknown) => {
        if (isMissing(error)) return [];
        throw error;
      });
      const intents: ClientIntent[] = [];
      for (const name of files) {
        if (!/^[a-f0-9]{64}\.json$/u.test(name)) continue;
        try {
          intents.push(decode(JSON.parse(await readFile(join(directory, name), 'utf8'))));
        } catch (error) {
          // Another client window can finish an action between enumeration and read.
          if (!isMissing(error)) throw error;
        }
      }
      return intents;
    },
    async remember(intent) {
      const target = file(intent.command_id);
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const temp = join(directory, randomUUID() + '.tmp');
      try {
        await writeFile(temp, JSON.stringify(intent), { flag: 'wx', mode: 0o600, flush: true });
        try {
          // Atomic create-if-absent. Concurrent callers with an explicit id share one record.
          await link(temp, target);
          return true;
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
          return false;
        }
      } finally {
        await rm(temp, { force: true });
      }
    },
    async forget(id) {
      await rm(file(id), { force: true });
    },
  };
}
