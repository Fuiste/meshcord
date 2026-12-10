import {
  normalizeMeshcoreChatName,
  parseMeshcoreBracketPrefix,
} from '../../shared/meshcoreReplyWire';
import { type MessageLinkPart, messageLinks } from './messageLinks';

export interface ChatPart extends MessageLinkPart {
  mention?: true;
}

// Keep raw message text available for packet identity and reaction hashes.
function displayedParts(body: string): MessageLinkPart[] {
  return messageLinks(body).map((part) => {
    if (part.href || !part.text.includes('@[') || !part.text.includes('#')) return part;
    const text = part.text.replace(/(?<![\p{L}\p{M}\p{N}_@/])@\[[^\]\r\n]*\]/gu, (marker) => {
      const { targetName, wireReplyKey } = parseMeshcoreBracketPrefix(marker);
      return wireReplyKey === undefined ? marker : `@[${targetName ?? ''}]`;
    });
    return { ...part, text };
  });
}

export function messagePreviewText(body: string): string {
  if (!body.includes('@[') || !body.includes('#')) return body;
  return displayedParts(body)
    .map((part) => part.text)
    .join('');
}

/** Match a complete wire name, keeping punctuation, neighbouring names and links intact. */
export function mentionMatcher(name: string | undefined) {
  const local = normalizeMeshcoreChatName(name ?? '');
  if (!local) return undefined;
  const literal = local.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll(' ', '\\s+');
  const boundary = String.raw`(?<![\p{L}\p{M}\p{N}_@/])`;
  const afterName = String.raw`(?![\p{L}\p{M}\p{N}_-]|\.[\p{L}\p{N}_])`;
  return {
    local,
    // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp
    // eslint-disable-next-line security/detect-non-literal-regexp -- the radio name is escaped before adding fixed word boundaries
    expression: new RegExp(boundary + '(?:@\\[([^\\]]*)\\]|@' + literal + afterName + ')', 'giu'),
  };
}

type Matcher = ReturnType<typeof mentionMatcher>;

function markMentions(part: MessageLinkPart, matcher: NonNullable<Matcher>): ChatPart[] {
  if (part.href || !part.text.includes('@')) return [part];
  const text = part.text.normalize('NFC');
  const parts: ChatPart[] = [];
  let start = 0;
  for (const match of text.matchAll(matcher.expression)) {
    if (match[1] !== undefined && normalizeMeshcoreChatName(match[1]) !== matcher.local) continue;
    if (match.index > start) parts.push({ text: text.slice(start, match.index) });
    parts.push({ text: match[0], mention: true });
    start = match.index + match[0].length;
  }
  if (!parts.length) return [part];
  if (start < text.length) parts.push({ text: text.slice(start) });
  return parts;
}

export function presentMessage(
  row: { text: string; direction: 'outbound' | 'inbound' },
  matcher: Matcher,
  replyOwner?: boolean,
) {
  const quoted = parseMeshcoreBracketPrefix(row.text);
  const body = quoted.hadBracketPrefix ? quoted.body : row.text;
  const plain = displayedParts(body);
  const parts: ChatPart[] =
    matcher && row.direction === 'inbound'
      ? plain.flatMap((part) => markMentions(part, matcher))
      : plain;
  const named =
    matcher && quoted.targetName && matcher.local === normalizeMeshcoreChatName(quoted.targetName);
  let attention: 'reply' | 'mention' | undefined;
  if (row.direction === 'inbound') {
    if (replyOwner === true) attention = 'reply';
    else if ((named && replyOwner === undefined) || parts.some((part) => part.mention))
      attention = 'mention';
  }
  return { quoted, parts, attention };
}
