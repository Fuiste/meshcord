import { parseMeshcoreOpenReactionWire } from '../../shared/meshcoreOpenReactionWire';
import type { StationDesktopHistory } from '../../shared/stationDesktop';
import { mentionMatcher, presentMessage } from './messageAttention';

const day = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

export function presentChatTimeline(
  messages: StationDesktopHistory['messages'],
  localName: string | undefined,
  replyOwners: StationDesktopHistory['reply_owners'],
) {
  const matcher = mentionMatcher(localName);
  let lastDay: string | null = null;
  let previousTime: number | null = null;
  return messages.map((message, index) => {
    // Older stations omit observed_at. An explicit null means the local time is unknown.
    const at =
      message.observation?.first_seen_at ??
      (message.observed_at === undefined ? message.timestamp : message.observed_at);
    const clock = new Date(at ?? message.timestamp);
    const displayClock = Number.isFinite(clock.getTime()) ? clock : null;
    const date = at !== null && displayClock ? day.format(displayClock) : null;
    const heading = date !== lastDay ? date : null;
    const prior = messages[index - 1];
    const grouped =
      !!prior &&
      date !== null &&
      date === lastDay &&
      at !== null &&
      previousTime !== null &&
      prior.sender === message.sender &&
      prior.direction === message.direction &&
      at >= previousTime &&
      at - previousTime < 300000;
    if (date !== null) lastDay = date;
    previousTime = at;
    return {
      ...presentMessage(message, matcher, replyOwners?.[message.message_id]),
      reaction: parseMeshcoreOpenReactionWire(message.text),
      message,
      heading,
      grouped,
      displayClock,
    };
  });
}
