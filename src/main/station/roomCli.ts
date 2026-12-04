import { CliUsageError } from './cliPlan';

/** A password goes to the authenticated station once. Keep it out of argv and shell history. */
export async function readRoomPassword(input: NodeJS.ReadStream): Promise<string> {
  if (input.isTTY) throw new CliUsageError('pipe the room password into --password-stdin');
  const scratch = Buffer.alloc(17);
  let size = 0;
  try {
    for await (const chunk of input) {
      const bytes: unknown = chunk;
      if (!(bytes instanceof Uint8Array) || size + bytes.byteLength > scratch.length)
        throw new CliUsageError('supply one password of up to 15 utf-8 bytes');
      scratch.set(bytes, size);
      size += bytes.byteLength;
    }
    if (size && scratch[size - 1] === 10) {
      size--;
      if (size && scratch[size - 1] === 13) size--;
    }
    const raw = scratch.subarray(0, size);
    if (raw.length > 15 || raw.some((n) => n === 0 || n === 10 || n === 13))
      throw new CliUsageError('supply one password of up to 15 utf-8 bytes');
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(raw);
    } catch {
      throw new CliUsageError('supply a utf-8 room password');
    }
  } finally {
    scratch.fill(0);
  }
}
