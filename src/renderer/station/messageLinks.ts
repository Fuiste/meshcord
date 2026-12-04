import {
  meshcoreGiphyMediaUrl,
  meshcoreGiphyPageUrl,
  parseMeshcoreGifId,
} from '../../shared/meshcoreGifWire';
import { webLink } from '../../shared/stationLinks';

export interface MessageLinkPart {
  text: string;
  href?: string;
  preview?: string;
}

export function messageLinks(body: string): MessageLinkPart[] {
  const shortGif = /^g:[\w-]+$/.test(body.trim()) ? parseMeshcoreGifId(body.trim()) : null;
  if (shortGif)
    return [
      {
        text: body,
        href: meshcoreGiphyPageUrl(shortGif),
        preview: meshcoreGiphyMediaUrl(shortGif),
      },
    ];
  const parts: MessageLinkPart[] = [];
  let offset = 0;
  for (const match of body.matchAll(/\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi)) {
    let text = match[0].replace(/[.,;:!?]+$/, '');
    while (text.endsWith(')') && text.split(')').length > text.split('(').length)
      text = text.slice(0, -1);
    const url = webLink(/^www\./i.test(text) ? 'https://' + text : text);
    if (!url) continue;
    if (match.index > offset) parts.push({ text: body.slice(offset, match.index) });
    const gif = /^(?:www\.|media\.)?giphy\.com$/.test(url.hostname)
      ? parseMeshcoreGifId(url.href)
      : null;
    parts.push({
      text,
      href: url.href,
      preview: gif ? meshcoreGiphyMediaUrl(gif) : url.protocol === 'https:' ? url.href : undefined,
    });
    offset = match.index + text.length;
  }
  if (offset < body.length) parts.push({ text: body.slice(offset) });
  return parts;
}
