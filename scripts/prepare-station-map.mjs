// Input: Natural Earth 5.1.2, geojson/ne_50m_land.geojson (public domain).
// Preserve polygon rings and simplify their shoreline to the map's overview resolution.
import { readFile, writeFile } from 'node:fs/promises';

const source = JSON.parse(await readFile(process.argv[2], 'utf8'));
function simplified(line) {
  const keep = new Set([0, line.length - 1]);
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    const [x, y] = line[start],
      [lastX, lastY] = line[end];
    const dx = lastX - x,
      dy = lastY - y,
      len = dx * dx + dy * dy;
    let max = 0.015 ** 2,
      split = -1;
    for (let i = start + 1; i < end; i++) {
      const [a, b] = line[i];
      const t = len ? Math.max(0, Math.min(1, ((a - x) * dx + (b - y) * dy) / len)) : 0;
      const distance = (a - (x + t * dx)) ** 2 + (b - (y + t * dy)) ** 2;
      if (distance > max) {
        max = distance;
        split = i;
      }
    }
    if (split !== -1) {
      keep.add(split);
      stack.push([start, split], [split, end]);
    }
  }
  return [...keep]
    .sort((a, b) => a - b)
    .map((i) => line[i].slice(0, 2).map((v) => Number(v.toFixed(3))));
}
const polygons = [];
for (const { geometry } of source.features) {
  for (const polygon of geometry.type === 'Polygon'
    ? [geometry.coordinates]
    : geometry.coordinates) {
    const [outer, ...holes] = polygon.map(simplified);
    if (outer.length >= 4) polygons.push([outer, ...holes.filter((r) => r.length >= 4)]);
  }
}
await writeFile(
  new URL('../src/renderer/station/natural-earth-land.geojson', import.meta.url),
  JSON.stringify({ type: 'MultiPolygon', coordinates: polygons }) + '\n',
);
