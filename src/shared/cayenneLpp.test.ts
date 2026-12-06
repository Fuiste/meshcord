import { expect, it } from 'vitest';

import { decodeCayenneLpp } from './cayenneLpp';

it('reads signed altitude in metres and continues to the next sensor channel', () => {
  const result = decodeCayenneLpp(Uint8Array.from([7, 121, 0xff, 0xc5, 12, 104, 0]));
  expect(result.truncated).toBe(false);
  expect(result.readings).toEqual([
    { channel: 7, typeId: 121, kind: 'altitude', values: { value: -59 }, unit: 'm' },
    { channel: 12, typeId: 104, kind: 'humidity', values: { value: 0 }, unit: '%' },
  ]);
});
