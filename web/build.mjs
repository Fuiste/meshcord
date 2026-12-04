import { copyFile, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { scenes } from './scenes.mjs';

const root = new URL('../', import.meta.url);
const output = new URL('site/meshcord-tour/', root);
const screens = new URL('screens/', output);
const screenshotNames = new Set(scenes.flatMap((scene) => scene.views.map((view) => view.image)));

// Stage only the tour and its public fixtures. Older documentation builds can coexist in site/.
await rm(output, { recursive: true, force: true });
await mkdir(screens, { recursive: true });
for (const file of ['index.html', 'style.css', 'tour.js', 'scenes.mjs']) {
  await copyFile(new URL(file, import.meta.url), new URL(file, output));
}
await copyFile(new URL('resources/station/meshcord.svg', root), new URL('meshcord.svg', output));
for (const name of screenshotNames) {
  await copyFile(
    new URL('docs/rebuild/assets/' + name + '.png', root),
    new URL(name + '.png', screens),
  );
}
console.log(
  'built station tour with ' +
    screenshotNames.size +
    ' fixture screenshots in ' +
    fileURLToPath(output),
);
