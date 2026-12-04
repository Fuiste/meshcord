/** Leading reply/tapback marker; name inside brackets may be empty on the wire (`@[] body`). */
const BRACKET_PREFIX = /^@\[([^\]]*)\]\s*(.*)$/su;
/** Optional parent key inside brackets. Peers may send seconds or milliseconds. */
const BRACKET_REPLY_KEY_SUFFIX = /#(\d{10,})$/;
const UNSAFE_WIRE_NAME = /\]|#\d{10,}$/u;

export function normalizeMeshcoreChatName(name: string): string {
  return name.trim().replace(/\s+/gu, ' ').normalize('NFC').toLowerCase();
}

/** Normalize a MeshCore reply target, returning empty for names the bracket wire cannot encode. */
export function sanitizeMeshcoreWireName(name: string): string {
  const normalized = name.replace(/\s+/g, ' ').trim();
  return UNSAFE_WIRE_NAME.test(normalized) ? '' : normalized;
}

/** Build a keyed reply prefix, e.g. `@[Name#1780235760]`. */
export function formatMeshcoreWireReplyPrefix(displayName: string, replyKey: number): string {
  const clean = sanitizeMeshcoreWireName(displayName);
  const name = clean.length > 0 ? clean : 'Unknown';
  const key = Math.trunc(replyKey);
  if (!Number.isFinite(key) || key <= 0) return `@[${name}]`;
  return `@[${name}#${key}]`;
}

/** Keyless tapback prefix: `@[Display Name]` (official companion tapback wire). */
export function formatMeshcoreWireTapbackPrefix(displayName: string): string {
  const clean = sanitizeMeshcoreWireName(displayName);
  return `@[${clean.length > 0 ? clean : 'Unknown'}]`;
}

/** Outbound tapback wire: keyless `@[Display Name] emoji` (official companion shape). */
export function buildMeshcoreOutboundTapbackWire(displayName: string, glyph: string): string {
  return `${formatMeshcoreWireTapbackPrefix(displayName)} ${glyph}`;
}

function parseMeshcoreBracketTarget(rawTarget: string): {
  targetName?: string;
  wireReplyKey?: number;
} {
  const trimmed = rawTarget.trim();
  if (!trimmed) return {};
  const keyMatch = BRACKET_REPLY_KEY_SUFFIX.exec(trimmed);
  if (!keyMatch) return { targetName: trimmed };
  const targetName = trimmed.slice(0, keyMatch.index).trim();
  const wireReplyKey = Number(keyMatch[1]);
  return {
    ...(targetName.length > 0 ? { targetName } : {}),
    ...(Number.isFinite(wireReplyKey) && wireReplyKey > 0 ? { wireReplyKey } : {}),
  };
}

/**
 * Parse a leading `@[Name] rest` segment (name may be empty — firmware sometimes sends `@[] body`).
 */
export function parseMeshcoreBracketPrefix(rawText: string): {
  hadBracketPrefix: boolean;
  targetName?: string;
  wireReplyKey?: number;
  body: string;
} {
  const t = rawText.trim();
  if (!t) return { hadBracketPrefix: false, body: '' };
  const match = BRACKET_PREFIX.exec(t);
  if (!match) return { hadBracketPrefix: false, body: t };
  const { targetName, wireReplyKey } = parseMeshcoreBracketTarget(match.at(1) ?? '');
  return {
    hadBracketPrefix: true,
    ...(targetName ? { targetName } : {}),
    ...(wireReplyKey != null ? { wireReplyKey } : {}),
    body: (match.at(2) ?? '').trim(),
  };
}
