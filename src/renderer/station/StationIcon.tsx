import { type ReactNode } from 'react';

// One stroke weight and viewbox keep the station's small navigation and instrument marks legible.
const marks = {
  observations: <path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5" />,
  radio: (
    <>
      <circle cx="12" cy="10" r="2" />
      <path d="m9 21 3-9 3 9M6.6 5a7 7 0 0 0 0 10M17.4 5a7 7 0 0 1 0 10M3.7 2a11 11 0 0 0 0 16M20.3 2a11 11 0 0 1 0 16" />
    </>
  ),
  chat: <path d="M3 4.5h18v13H8l-5 4z" />,
  network: (
    <>
      <circle cx="12" cy="5" r="2.3" />
      <circle cx="4" cy="18" r="2.3" />
      <circle cx="20" cy="18" r="2.3" />
      <path d="m10.8 7-5.4 9m7.8-9 5.4 9" />
    </>
  ),
  map: <path d="m2.5 5.5 6-3 7 3 6-3v16l-6 3-7-3-6 3zM8.5 2.5v16m7-13v16" />,
  tools: (
    <>
      <rect x="2.5" y="4" width="19" height="16" rx="2" />
      <path d="M3 10h18m-12 0v10" />
    </>
  ),
  rooms: <path d="M2.5 4h14v10H7l-4.5 3.5zM17 8h4.5v13L17 17h-6v-3" />,
  boards: (
    <path d="M2.5 3.5c4-1 6.5 0 9.5 2 3-2 5.5-3 9.5-2v16c-4-1-6.5 0-9.5 2-3-2-5.5-3-9.5-2zM12 5.5v16" />
  ),
  spectrum: <path d="M1.5 12h5l3-8 4.5 16 3-10 2 2H23" />,
  settings: (
    <>
      <path d="M2 6h8m5 0h7M2 12h13m5 0h2M2 18h3m5 0h12" />
      <circle cx="12.5" cy="6" r="2.5" />
      <circle cx="17.5" cy="12" r="2.5" />
      <circle cx="7.5" cy="18" r="2.5" />
    </>
  ),
  search: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="m15 15 6 6" />
    </>
  ),
  hash: <path d="M5 8h16M3 16h16M10 2 6 22M18 2l-4 20" />,
  add: <path d="M12 4v16M4 12h16" />,
  trash: <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />,
  direct: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M16 8v6c0 4 6 2 6-3a10 10 0 1 0-4.5 9" />
    </>
  ),
  chevron: <path d="m6 9 6 6 6-6" />,
  attachment: (
    <path d="m8 13 7.5-7.5a3 3 0 0 1 4.2 4.2L10 19.5A5 5 0 0 1 3 12.4L14 1.5M8 13a1.5 1.5 0 0 0 2.2 2l6-6" />
  ),
  photo: (
    <>
      <rect x="2.5" y="4" width="19" height="16" rx="2" />
      <circle cx="8" cy="9" r="1.4" />
      <path d="m3 18 5-5 3 3 4.5-6 6 7" />
    </>
  ),
  report: (
    <>
      <path d="M5 2.5h10l4 4v15H5zM14 3v5h5M8.5 12h7m-7 4h5" />
    </>
  ),
  send: <path d="m2 3 20 9L2 21l3.5-9zM5.5 12H17" />,
  mute: (
    <>
      <path d="M8 9a4 4 0 0 1 8 0v4l2 3H6l2-3zM10 19a2 2 0 0 0 4 0" />
      <path d="m3 3 18 18" />
    </>
  ),
  bell: <path d="M8 9a4 4 0 0 1 8 0v4l2 3H6l2-3zM10 19a2 2 0 0 0 4 0" />,
  reply: <path d="m9 5-7 7 7 7M3 12h9c5 0 8.5 2 10 6-1-7-4-10-10-10" />,
  smile: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M7.5 14.5c2 3 7 3 9 0M8.5 9.1h.01m7 0h.01" />
    </>
  ),
  signal: <path d="M3 20v-3m5 3v-7m5 7V9m5 11V4" />,
  copy: (
    <>
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M15.5 5.5V3H3v12.5h2.5" />
    </>
  ),
  close: <path d="m5 5 14 14M19 5 5 19" />,
} satisfies Record<string, ReactNode>;

export type StationMark = keyof typeof marks;
export function StationIcon({ name }: { name: StationMark }) {
  return (
    <svg
      aria-hidden="true"
      className="station-icon"
      viewBox={name === 'radio' ? '-1.5 -1.5 27 27' : '0 0 24 24'}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {marks[name]}
    </svg>
  );
}
export function StationBrand() {
  return (
    <div className="station-brand">
      <StationIcon name="radio" />
      meshcord
    </div>
  );
}
