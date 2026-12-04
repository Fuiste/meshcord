import { rename } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { type ElectronApplication, expect, type Page, type Request } from '@playwright/test';

import type { startMeshcoreRadio } from './meshcore-radio';

export async function verifyLocalMapPack(
  app: ElectronApplication,
  page: Page,
  root: string,
  radio: Awaited<ReturnType<typeof startMeshcoreRadio>>,
  cli: (...args: string[]) => Promise<unknown>,
  capture: (name: string) => Promise<void>,
) {
  const src = join(root, 'survey.mbtiles');
  const tiles = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 768;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#263c35';
    ctx.fillRect(0, 0, 768, 768);
    for (let i = -24; i < 75; i++) {
      ctx.beginPath();
      ctx.strokeStyle = i % 5 === 0 ? '#739179' : '#48634f';
      for (let x = 0; x <= 768; x += 4) {
        const y =
          i * 14 + 40 * Math.cos(x / 123 + i / 12) + 22 * Math.sin(x / 70 - i / 8) + x * 0.12;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(0, 195);
    ctx.bezierCurveTo(300, 220, 230, 580, 768, 595);
    ctx.strokeStyle = '#5e9ca8';
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(10, 620);
    ctx.bezierCurveTo(140, 280, 600, 480, 745, 100);
    ctx.setLineDash([7, 5]);
    ctx.strokeStyle = '#d8bb7d';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = '13px sans-serif';
    ctx.fillStyle = '#e5ddbb';
    ctx.fillText('fixture trail', 435, 361);
    const tile = document.createElement('canvas');
    tile.width = tile.height = 256;
    const out: { dx: number; dy: number; base64: string }[] = [];
    for (let row = 0; row < 3; row++)
      for (let col = 0; col < 3; col++) {
        tile.getContext('2d')!.drawImage(canvas, col * 256, row * 256, 256, 256, 0, 0, 256, 256);
        out.push({ dx: col - 1, dy: row - 1, base64: tile.toDataURL('image/png').split(',')[1] });
      }
    return out;
  });
  const db = new DatabaseSync(src);
  try {
    db.exec(
      'CREATE TABLE metadata(name TEXT,value TEXT); CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB, PRIMARY KEY(zoom_level,tile_column,tile_row));',
    );
    const put = db.prepare('INSERT INTO metadata VALUES(?,?)');
    for (const [key, value] of Object.entries({
      name: 'survey sheets',
      format: 'png',
      minzoom: '9',
      maxzoom: '9',
      center: '-122.35,47.62,9',
      attribution: '© survey team',
    }))
      put.run(key, value);
    const cellX = Math.floor(((180 - 122.35) / 360) * 512);
    const cellY = Math.floor((1 - Math.asinh(Math.tan((47.62 * Math.PI) / 180)) / Math.PI) * 256);
    const insert = db.prepare('INSERT INTO tiles VALUES(9,?,?,?)');
    for (const t of tiles)
      insert.run(cellX + t.dx, 511 - (cellY + t.dy), Buffer.from(t.base64, 'base64'));
  } finally {
    db.close();
  }
  const outgoing = radio.channelSends.length + radio.directSends.length;
  const urls: string[] = [];
  const count = (r: Request) => {
    if (/^https?:/.test(r.url())) urls.push(r.url());
  };
  page.on('request', count);
  try {
    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
    }, src);
    await page.getByRole('button', { name: 'add offline map pack' }).click();
    await expect(page.getByText(/natural earth.*survey sheets.*survey team/)).toBeVisible();
    const images = page.locator('[data-local-raster="ready"]');
    await expect(images.first()).toBeVisible();
    expect(await cli('map', 'pack')).toMatchObject({
      pack: { name: 'survey sheets', format: 'png', minZoom: 9, maxZoom: 9 },
    });
    await rename(src, join(root, 'original-survey.mbtiles'));
    await page.getByRole('button', { name: 'chat', exact: true }).click();
    await page.getByRole('button', { name: 'map', exact: true }).click();
    await page.getByRole('button', { name: 'view pack area' }).click();
    await expect(images.first()).toBeVisible();
    await capture('station-map-pack');
    await page.getByRole('checkbox', { name: 'survey sheets' }).uncheck();
    await expect(images).toHaveCount(0);
    await expect(page.locator('.station-map-land').first()).toBeVisible();
    await expect(
      page
        .locator('.station-map-place span')
        .filter({ hasText: /^Seattle$/ })
        .first(),
    ).toBeVisible();
    // The fixture's Juniper contact is at Seattle Center, on dry land west of Lake Washington.
    await expect
      .poll(() =>
        page.evaluate(() => {
          const map = document.querySelector('.station-map-canvas');
          const pins = map?.querySelectorAll<SVGPathElement>('path[aria-label="Juniper Base"]');
          const land = map?.querySelectorAll<SVGPathElement>('.station-map-land');
          if (!pins?.length || !land?.length) return false;
          return [...pins].some((pin) => {
            const box = pin.getBoundingClientRect();
            const point = new DOMPoint(box.x + box.width / 2, box.y + box.height / 2);
            return [...land].some((path) => {
              const transform = path.getScreenCTM();
              return (
                transform !== null && path.isPointInFill(point.matrixTransform(transform.inverse()))
              );
            });
          });
        }),
      )
      .toBe(true);
    await page.getByRole('button', { name: 'remove local pack' }).click();
    await expect(page.getByRole('button', { name: 'add offline map pack' })).toBeVisible();
    expect(await cli('map', 'pack')).toEqual({ pack: null });
    expect(urls).toEqual([]);
    expect(radio.channelSends.length + radio.directSends.length).toBe(outgoing);
  } finally {
    page.off('request', count);
  }
}
