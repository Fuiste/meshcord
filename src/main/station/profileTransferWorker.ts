import { stageLegacyProfile } from './profileCapture';
import { exportStationProfile } from './profileExport';

// A disposable Node process owns sqlite and the legacy native leveldb reader.
async function main() {
  const [action, source, destination] = process.argv.slice(2);
  if (action === 'preview') return stageLegacyProfile(source, destination);
  if (action === 'export') return exportStationProfile(source, destination);
  throw new Error('unknown profile file operation');
}
void main().then(
  (value) => process.stdout.write(JSON.stringify(value)),
  (error: unknown) => {
    process.stderr.write(error instanceof Error ? error.message : 'profile file operation failed');
    process.exitCode = 1;
  },
);
