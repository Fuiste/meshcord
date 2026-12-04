import { open } from 'node:fs/promises';
import { basename } from 'node:path';

import { inspectCompanionImage } from '../../shared/stationFirmware';
import { inspectRakBootloader, maxFirmwareFileBytes } from '../../shared/stationUf2';
import { CliUsageError } from './cliExit';

export const firmwareUsage = `  meshcord firmware inspect <release-file>     verify a cataloged companion image offline
  meshcord firmware bootloader <INFO_UF2.TXT> identify a mounted rak4631 bootloader`;

export async function inspectFirmwareFile(file: string, bootloader: boolean) {
  const name = basename(file);
  if (bootloader && name.toUpperCase() !== 'INFO_UF2.TXT')
    throw new CliUsageError('select INFO_UF2.TXT');
  const handle = await open(file, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || !stat.size || stat.size > (bootloader ? 4096 : maxFirmwareFileBytes))
      throw new CliUsageError('invalid firmware file size or type');
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const chunk = await handle.read(bytes, offset, bytes.length - offset, offset);
      if (!chunk.bytesRead) throw new CliUsageError('firmware file changed while reading');
      offset += chunk.bytesRead;
    }
    if ((await handle.stat()).size !== bytes.length)
      throw new CliUsageError('firmware file changed while reading');
    return bootloader
      ? inspectRakBootloader(bytes.toString('utf8'))
      : inspectCompanionImage(name, bytes);
  } finally {
    await handle.close();
  }
}
