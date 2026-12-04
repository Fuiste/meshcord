import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { MultiPolygon, Position } from 'geojson';
import { expect, it } from 'vitest';

import { nearestLongitude, worldCopies } from './mapGeography';

const geometry = (name: string) =>
  JSON.parse(
    readFileSync(resolve('src/renderer/station/natural-earth-' + name + '.geojson'), 'utf8'),
  ) as MultiPolygon;
function inside([x, y]: Position, ring: Position[]) {
  return ring.slice(1).reduce((hit, [c, d], i) => {
    const [a, b] = ring[i];
    return b > y !== d > y && x < ((c - a) * (y - b)) / (d - b) + a ? !hit : hit;
  }, false);
}
const covers = (g: MultiPolygon, pt: Position) =>
  g.coordinates.some(([outer, ...holes]) => inside(pt, outer) && !holes.some((h) => inside(pt, h)));
it('places seattle landmarks on the correct shore in both the canonical and pacific-centered world', () => {
  const land = geometry('land'),
    lakes = geometry('lakes');
  const point = [-122.3321, 47.6062],
    lake = [-122.25, 47.62],
    sound = [-122.44, 47.61];
  expect(covers(land, point) && !covers(lakes, point)).toBe(true);
  expect(covers(lakes, lake)).toBe(true);
  expect(covers(land, sound)).toBe(false);
  for (const center of [-122, 238]) {
    const [copy] = worldCopies(center - 1, center + 1);
    expect(nearestLongitude(point[0], center)).toBeCloseTo(point[0] + copy * 360);
  }
  expect(worldCopies(175, 185)).toEqual([0, 1]);
  expect(worldCopies(-185, -175)).toEqual([-1, 0]);
});
