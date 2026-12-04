export function conversationLabel(name: string, channel: boolean): string {
  if (!name) return 'unnamed conversation';
  return channel && name.startsWith('#') ? name.slice(1) : name;
}
