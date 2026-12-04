import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { expect, it } from 'vitest';

import { planCli } from './cliPlan';

const docs = join(import.meta.dirname, '../../../docs/rebuild');
const key = 'ab'.repeat(32);
const values: Record<string, string> = {
  radio: key,
  'full-key': key,
  'host-key': key,
  'peer-key': key,
  digest: key,
  flags: '0',
  address: '0123456789ab',
  host: 'localhost',
  port: '9010',
  slot: '1',
  n: '1',
  'discussion-id': 'd:bridge',
  'capture-id': '12aa4542-e794-4fd2-8aee-09a1829ff369',
};
function parse(example: string) {
  const line = example.replace(/<([^>]+)>/g, (_, s: string) => values[s] ?? 'fixture');
  const args = (line.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((v) => v.replace(/^["']|["']$/g, ''));
  expect(() => planCli(args, () => 'test-command'), example).not.toThrow();
}
it('accepts the documented operator commands in the client vocabulary, station guide and package instructions', async () => {
  const [client, source, pkg] = await Promise.all(
    ['clients.md', 'station-preview.md', 'windows-package.md'].map((f) =>
      readFile(join(docs, f), 'utf8'),
    ),
  );
  const table = client.split('## commands in the current cli')[1].split('## wire interface')[0];
  const sourceTable = source.split('## use chat')[1].split('prefix each command')[0];
  const examples = [
    ...table.matchAll(/^\| [^\n]+$/gm),
    ...sourceTable.matchAll(/^\| [^\n]+$/gm),
  ].flatMap((match) => Array.from(match[0].matchAll(/\x60([^\x60]+)\x60/g), (v) => v[1]));
  expect(examples.length).toBeGreaterThan(40);
  for (const example of examples) parse(example);
  for (const match of pkg.matchAll(/^meshcord (.+)$/gm)) parse(match[1]);
});
