import { expandMeshtasticPskAlias } from '../shared/meshtasticDefaultPublicPsk';
import { sanitizeLogMessage } from './sanitize-log-message';

/**
 * Parse a base64-encoded PSK for Meshtastic MQTT (AES-128-CTR or AES-256-CTR).
 * Accepts exactly 16 or 32 decoded bytes. A single decoded byte is a firmware PSK shorthand
 * alias (e.g. "AQ==" = 0x01, the default channel key) and is expanded via
 * expandMeshtasticPskAlias — NOT zero-padded, which would produce the wrong key/channel hash.
 * Other lengths are rejected (returns null).
 */
export function parsePsk(b64: string): Buffer | null {
  if (!b64.trim()) return null;
  let raw: Buffer;
  try {
    raw = Buffer.from(b64, 'base64');
  } catch (e: unknown) {
    console.debug(
      '[main/mqtt-manager] catch:',
      sanitizeLogMessage(e instanceof Error ? e.message : String(e)),
    );

    return null;
  }
  if (raw.length === 0) return null;
  if (raw.length === 16 || raw.length === 32) return raw;
  if (raw.length === 1) {
    const expanded = expandMeshtasticPskAlias(raw[0]);
    if (expanded) return Buffer.from(expanded);
  }
  if (raw.length < 16) {
    const out = Buffer.alloc(16, 0);
    raw.copy(out, 0, 0, raw.length);
    return out;
  }
  return null;
}
