import { describe, expect, it } from 'vitest';

import { inspectCompanionImage, inspectHeltecImage } from '../../shared/stationFirmware';
import {
  inspectRakBlocks,
  inspectRakBootloader,
  inspectRakFirmware,
} from '../../shared/stationUf2';
import { planCli } from './cliPlan';

function image(blocks: number) {
  const bytes = Buffer.alloc(512 * blocks);
  for (let i = 0; i < blocks; i++) {
    const base = 512 * i;
    const fields = [0x0a324655, 0x9e5d5157, 0x2000, 0x26000 + 256 * i, 256, i, blocks, 0xada52840];
    fields.forEach((value, index) => bytes.writeUInt32LE(value, base + index * 4));
    bytes.writeUInt32LE(0x0ab16f30, base + 508);
  }
  bytes.writeUInt32LE(0x20040000, 32);
  bytes.writeUInt32LE(0x26021, 36);
  return bytes;
}
const info =
  'UF2 Bootloader 0.4.3\nModel: WisBlock RAK4631 Board\nBoard-ID: WisBlock-RAK4631-Board\nSoftDevice: S140 6.1.1\n';
describe('station firmware inspection', () => {
  it('distinguishes heltec display variants and validates merged esp32-s3 images', () => {
    const file = 'heltec_v4_tft_companion_radio_usb-v1.19.0-a292187-merged.bin';
    const data = new Uint8Array(0x10018);
    expect(() => inspectCompanionImage(file, data, 'Heltec V4.3 OLED')).toThrow('does not match');
    expect(() => inspectCompanionImage(file, data, 'Heltec V4')).toThrow('does not match');
    expect(() => inspectCompanionImage(file, data, 'Heltec V4.3 TFT')).toThrow('size');
    expect(() => inspectHeltecImage(data, 16)).toThrow('chip');
    data[0] = data[0x10000] = 0xe9;
    data[12] = data[0x1000c] = 9;
    data[3] = 0x4f;
    expect(() => inspectHeltecImage(data, 16)).toThrow('partition');
  });
  it('checks every application block, its range, family, sequence and entry point', () => {
    const valid = image(2);
    expect(inspectRakBlocks(valid)).toEqual({
      blocks: 2,
      start_address: 0x26000,
      end_exclusive: 0x26200,
    });
    for (const [offset, bytes] of [
      [512 + 12, 0x25000],
      [512 + 20, 0],
      [512 + 24, 3],
      [512 + 28, 0],
      [512 + 508, 0],
      [36, 0x26020],
    ]) {
      const bad = Buffer.from(valid);
      bad.writeUInt32LE(bytes, offset);
      expect(() => inspectRakBlocks(bad)).toThrow();
    }
    const fake = image(1963);
    expect(() =>
      inspectRakFirmware('RAK_4631_companion_radio_usb-v1.19.0-a292187.uf2', fake),
    ).toThrow('sha-256');
    expect(() => inspectRakFirmware('rak_repeater.uf2', fake)).toThrow('cataloged');
  });
  it('requires the manufacturer board id, exact softdevice and an identified bootloader version', () => {
    expect(inspectRakBootloader(info)).toMatchObject({ bootloader: '0.4.3' });
    for (const bad of [
      info.replace('6.1.1', '7.3.0'),
      info.replace('WisBlock-RAK4631-Board', 'nRF52840-Feather-revD'),
      info + 'Board-ID: WisBlock-RAK4631-Board\n',
      info.replace('0.4.3', '9.9.9'),
    ])
      expect(() => inspectRakBootloader(bad)).toThrow();
  });
  it('keeps offline image inspection separate from the radio session', () => {
    expect(planCli(['firmware', 'inspect', 'file.uf2'], () => 'x')).toMatchObject({
      action: 'inspect-firmware',
      bootloader: false,
    });
    expect(() =>
      planCli(['firmware', 'inspect', 'file.uf2', '--radio', '00'.repeat(32)], () => 'x'),
    ).toThrow();
  });
});
