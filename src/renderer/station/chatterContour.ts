import type { StationDesktopHistory, StationDesktopSnapshot } from '../../shared/stationDesktop';

type Message = Pick<StationDesktopHistory['messages'][number], 'direction' | 'sender'>;
type Conversation = Pick<
  StationDesktopSnapshot['conversations'][number],
  'radio_id' | 'kind' | 'peer_key' | 'peer_type'
>;

export function chatterIdentity(message: Message, conversation: Conversation): string {
  if (message.direction === 'outbound') return 'key:' + conversation.radio_id.toLowerCase();
  if (conversation.kind === 'direct' && conversation.peer_key && conversation.peer_type !== 3)
    return 'key:' + conversation.peer_key.toLowerCase();
  // Group text carries an advertised name. A room host may relay messages from many senders.
  return 'name:' + message.sender.trim().normalize('NFC').toLowerCase();
}

interface Point {
  x: number;
  y: number;
}

function midpoint(a: Point, b: Point) {
  return ((a.x + b.x) / 2).toFixed(1) + ' ' + ((a.y + b.y) / 2).toFixed(1);
}

function smoothLoop(points: Point[]) {
  const start = midpoint(points[points.length - 1], points[0]);
  const curves = points.map((point, i) => {
    const next = points[(i + 1) % points.length];
    return 'Q' + point.x.toFixed(1) + ' ' + point.y.toFixed(1) + ' ' + midpoint(point, next);
  });
  return 'M' + start + curves.join('') + 'Z';
}

export function chatterContour(identity: string) {
  // FNV-1a keeps a chatter's palette and contours stable across launches.
  let seed = 2166136261;
  for (const byte of new TextEncoder().encode(identity)) seed = Math.imul(seed ^ byte, 16777619);
  const tone = (seed >>> 0) % 6;
  const sample = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const rotation = sample() * Math.PI * 2;
  const offsets = Array.from({ length: 7 }, (_, i) => {
    const angle = rotation + (i * Math.PI * 2) / 7;
    const radius = 21 * (0.56 + sample() * 0.5);
    return { x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
  const summit = { x: (sample() - 0.5) * 14, y: (sample() - 0.5) * 14 };
  const paths = [1, 0.63, 0.26].map((scale) =>
    smoothLoop(
      offsets.map(({ x, y }) => ({
        x: 24 + x * scale + summit.x * (1 - scale),
        y: 24 + y * scale + summit.y * (1 - scale),
      })),
    ),
  );
  return { paths, tone };
}
