// The MECP English code list is published under CC BY 4.0 by https://github.com/mecp-org/MECP.
import { decode, encode, getByteLength, type Severity } from './engine';
import labels from './languages/en.json';

export const reportLabels = labels;
export const reportSeverities = ['mayday', 'urgent', 'safety', 'routine'] as const;

export const chatPacketBudget = (direct: boolean, sender?: string) =>
  direct || !sender ? 160 : 160 - getByteLength(sender + ': ');

export function reportDraft(
  severity: number,
  codes: readonly string[],
  details: string,
  packetBytes = 160,
) {
  const limit = Math.min(packetBytes, 160);
  const encoded = encode(severity as Severity, [...codes], details);
  const parsed = decode(encoded.message);
  let error: string | undefined;
  if (!Number.isInteger(severity) || severity < 0 || severity > 3) error = 'choose a severity';
  else if (!codes.length) error = 'choose at least one code';
  else if (
    codes.some((code) => !Object.hasOwn(labels.codes, code)) ||
    new Set(codes).size !== codes.length
  )
    error = 'choose distinct codes from the list';
  else if (!parsed.valid || parsed.codes.join(' ') !== codes.join(' ') || /[\p{Cc}]/u.test(details))
    error = 'use one line of details, with report codes in the code list';
  else if (encoded.byteLength > limit) error = 'report exceeds the single-packet limit';
  return { text: encoded.message, bytes: encoded.byteLength, limit, error };
}
