import { expect, it } from 'vitest';

import { decodeRadioMedia } from './meshcoreMedia';

it.each([
  [0xa0, 'primary'],
  [0xa1, 'radio2'],
  [0xff, null],
] as const)('decodes raw media reception with profile marker %i', (marker, profile) => {
  const frame = Buffer.from([0x84, 0xec, 0xa0, marker, 1, 2]);
  expect(decodeRadioMedia(frame, 'radio', 1234)).toMatchObject({
    bytes: Buffer.from([1, 2]),
    reception: { observed_at: 1234, profile, snr_db: -5 },
  });
});
