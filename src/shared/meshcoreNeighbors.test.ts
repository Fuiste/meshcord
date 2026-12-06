import { expect, it } from 'vitest';

import { parseRepeaterNeighbors } from './meshcoreNeighbors';

it('distinguishes a reported empty list from an unrecognized or partial neighbor reply', () => {
  expect(parseRepeaterNeighbors('-none-')).toEqual([]);
  expect(parseRepeaterNeighbors('1234ABCD:0:-17\n1234ABCD:21:0')).toEqual([
    { prefix: '1234abcd', ageSeconds: 0, snrDb: -4.25 },
    { prefix: '1234abcd', ageSeconds: 21, snrDb: 0 },
  ]);
  expect(parseRepeaterNeighbors('1234abcd:21:0\n1234')).toBeUndefined();
  expect(parseRepeaterNeighbors('')).toBeUndefined();
});
