interface Companion {
  sendChannelTextMessage(channel: number, text: string): Promise<void>;
}
type Observer = (
  handle: Companion,
  channel: number,
  text: string,
  start: number,
  end: number,
) => void;
let observer: Observer | undefined;

export function observeCompanionChannelSends(listener: Observer): void {
  observer = listener;
}

/** meshcore.js stamps GRP_TXT with the current Unix second synchronously on entry. */
export function sendObservedChannelText(
  handle: Companion,
  channel: number,
  text: string,
): Promise<void> {
  const start = Math.floor(Date.now() / 1000);
  const handoff = handle.sendChannelTextMessage(channel, text);
  observer?.(handle, channel, text, start, Math.floor(Date.now() / 1000));
  return handoff;
}
