// Input directory: Natural Earth v5.1.2 geojson (public domain).
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const read = async (name) =>
  JSON.parse(await readFile(join(process.argv[2], 'ne_10m_' + name + '.geojson'), 'utf8')).features;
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
    let max = 0.006 ** 2,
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
function polygons(sources) {
  const polygons = [];
  for (const { geometry } of sources) {
    for (const polygon of geometry.type === 'Polygon'
      ? [geometry.coordinates]
      : geometry.coordinates) {
      const [outer, ...holes] = polygon.map(simplified);
      if (outer.length >= 4) polygons.push([outer, ...holes.filter((r) => r.length >= 4)]);
    }
  }
  return { type: 'MultiPolygon', coordinates: polygons };
}
// Keep one ring per line: the packaged offline layer only needs coordinate precision.
function save(name, data) {
  const polygons = data.coordinates.map(
    (polygon) => '[' + polygon.map((ring) => JSON.stringify(ring)).join(',\n') + ']',
  );
  return writeFile(
    new URL('../src/renderer/station/natural-earth-' + name, import.meta.url),
    '{"type":"MultiPolygon","coordinates":[\n' + polygons.join(',\n') + '\n]}\n',
  );
}
await save('land.geojson', polygons(await read('land')));
await save(
  'lakes.geojson',
  polygons([...(await read('lakes')), ...(await read('lakes_north_america'))]),
);
const places = (await read('populated_places_simple'))
  .map(({ geometry, properties }) => [
    properties.name_en || properties.name,
    Number(geometry.coordinates[0].toFixed(3)),
    Number(geometry.coordinates[1].toFixed(3)),
    properties.scalerank,
  ])
  .sort((a, b) => a[3] - b[3]);
const labels = new URL('../src/renderer/station/natural-earth-places.json', import.meta.url);
await writeFile(labels, '[\n' + places.map((place) => JSON.stringify(place)).join(',\n') + '\n]\n');
