import { memo } from 'react';

import { chatterContour } from './chatterContour';

export const StationAvatar = memo(function StationAvatar({ identity }: { identity: string }) {
  const { paths, tone } = chatterContour(identity);
  return (
    <svg aria-hidden="true" className="station-avatar" data-tone={tone} viewBox="0 0 48 48">
      <g fill="none" stroke="currentColor" strokeWidth="2.55">
        <path d={paths[0]} />
        <path d={paths[1]} />
      </g>
      <path d={paths[2]} fill="currentColor" />
    </svg>
  );
});
