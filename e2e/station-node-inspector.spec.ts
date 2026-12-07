import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from '@playwright/test';

import {
  authorizeE2eProfile,
  closeApp,
  disposeUserData,
  launchApp,
  type LaunchedApp,
  stationTestRuntime,
} from './electronApp';
import { startMeshcoreRadio } from './fixtures/meshcore-radio';
import { makeSignedAdvert } from './fixtures/signed-advert';
import { verifyStationRepeater } from './fixtures/station-repeater-desktop';

test('node inspector retains readings and pins across peers without sending on navigation', async () => {
  test.setTimeout(90_000);
  const root = await mkdtemp(join(tmpdir(), 'mesh-e2e-'));
  authorizeE2eProfile(root);
  const home = join(root, 'stations');
  const radio = await startMeshcoreRadio();
  radio.addChatContact(53, 'Ridge Mobile');
  radio.addRepeater(54, 'Ridge Relay');
  radio.addSensor(55, 'Creek Sensor');
  const { cli, runtime } = stationTestRuntime();
  const service = spawn(runtime, [cli, 'serve'], {
    env: { ...process.env, MESHCORD_STATION_HOME: home },
    windowsHide: true,
    stdio: 'ignore',
  });
  const exited = once(service, 'exit');
  let app: LaunchedApp | undefined;
  try {
    await expect
      .poll(() =>
        access(join(home, 'default', 'station-local', 'endpoint.json')).then(
          () => true,
          () => false,
        ),
      )
      .toBe(true);
    app = await launchApp({ stationHome: home, userDataDir: root });
    const station = app.page;
    await station.getByRole('button', { name: 'open station' }).click();
    await station.getByRole('button', { name: 'tcp', exact: true }).click();
    await station.getByRole('textbox', { name: 'host', exact: true }).fill('127.0.0.1');
    await station.getByRole('spinbutton', { name: 'port', exact: true }).fill(String(radio.port));
    await station.getByRole('button', { name: 'add companion', exact: true }).click();
    await station.getByRole('button', { name: 'connect', exact: true }).click();
    await expect(station.getByRole('button', { name: 'disconnect', exact: true })).toBeVisible();
    await verifyStationRepeater(station, radio, async (name) => {
      const capture = async (label: string) => {
        const path = test.info().outputPath(label + '.png');
        await station.screenshot({ path });
        await test.info().attach(label, { path, contentType: 'image/png' });
      };
      await capture(name);
      const previous = await app!.app.evaluate(({ BrowserWindow }) => {
        const window = BrowserWindow.getAllWindows()[0];
        const size = window.getContentSize();
        window.setContentSize(800, 680);
        return size;
      });
      try {
        await expect.poll(() => station.evaluate(() => window.innerWidth)).toBe(800);
        const surface = station.getByRole('region', {
          name: name === 'station-node-watchlist' ? 'favorite nodes' : 'selected station',
        });
        await expect
          .poll(() => surface.evaluate((s) => s.scrollWidth - s.clientWidth))
          .toBeLessThanOrEqual(1);
        if (name === 'station-node-history') {
          await expect(surface.getByRole('button', { name: 'close details' })).toBeInViewport();
          await expect(surface.getByRole('button', { name: 'back to readings' })).toBeInViewport({
            ratio: 1,
          });
          await expect(surface.getByRole('img', { name: /voltage over time/ })).toBeInViewport({
            ratio: 0.95,
          });
        }
        await capture(name + '-docked');
      } finally {
        await app!.app.evaluate(({ BrowserWindow }, [width, height]) => {
          BrowserWindow.getAllWindows()[0].setContentSize(width, height);
        }, previous);
      }
    });
    const heard = makeSignedAdvert('Pine Beacon');
    radio.registerSignedAdvert(heard, 'manual');
    radio.pushRxLog(heard.packet);
    const inventory = station.getByRole('combobox', { name: 'inventory', exact: true });
    await inventory.selectOption('heard');
    await station.getByRole('button', { name: heard.name, exact: true }).click();
    const beacon = station.getByRole('dialog', { name: heard.name });
    const save = beacon.getByRole('button', { name: 'save to radio', exact: true });
    await expect(save).toBeEnabled();
    expect(radio.advertImports).toHaveLength(0);
    await save.click();
    await expect(beacon).toContainText('contact verified in radio inventory');
    await expect(save).toHaveCount(0);
    expect(radio.advertImports).toEqual([Buffer.concat([Buffer.from([18]), heard.packet])]);
    expect(radio.advertSaves).toHaveLength(1);
    await beacon.getByRole('button', { name: 'close details' }).click();
    await inventory.selectOption('radio');
    await expect(station.getByRole('button', { name: heard.name, exact: true })).toBeVisible();
    expect(app.rendererConsoleErrors).toEqual([]);
  } finally {
    try {
      if (app) await closeApp(app);
    } finally {
      service.kill();
      await exited;
      await radio.close();
      await disposeUserData(root);
    }
  }
});
