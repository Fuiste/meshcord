import { sha256 } from '@noble/hashes/sha2.js';

import { bytesToHex } from './hexBytes';
import { inspectRakFirmware } from './stationUf2';

const release = '1.19.0';
const suffix = '-v1.19.0-a292187-merged.bin';
const boards = [
  {
    name: 'heltec v3',
    prefix: 'Heltec_v3',
    flash: 8,
    usb: [731760, '8618493d9e7079f923c8906c41adff2d2272487409c8404144d058a1d7e88c08'],
    ble: [1745600, 'cf64e8c400e0f88ff7bb43a961cfbca15725bda76a3cb00228416dfd5478754b'],
  },
  {
    name: 'heltec v4 oled',
    prefix: 'heltec_v4',
    flash: 16,
    usb: [730400, 'e5dc6314bd8d6e85ce2d06a04b82c45e642f7badfc9a00f6de9eb9fcc616af23'],
    ble: [1770800, '3f2287aa5001b2acf01f7e33e8042920dd8310172c40521747448cc75bd55aa1'],
  },
  {
    name: 'heltec v4 tft',
    prefix: 'heltec_v4_tft',
    flash: 16,
    usb: [732496, '559f3231f11f11c14e1f4c1ed00193fc5637c72dca9d920cf29ca0fe139c9649'],
    ble: [1746080, 'c320fd214b4156ecb93ef0bfcec152837179ab7e82b2346dbf54334a719f0c12'],
  },
] as const;
export function inspectHeltecImage(data: Uint8Array, capacityMiB: 8 | 16) {
  if (data.byteLength < 0x10018) throw new Error('incomplete merged companion image');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const megabytes = 1 << (view.getUint8(3) >>> 4);
  if (
    data[0] !== 0xe9 ||
    data[0x10000] !== 0xe9 ||
    view.getUint16(12, true) !== 9 ||
    view.getUint16(0x1000c, true) !== 9 ||
    megabytes !== capacityMiB
  )
    throw new Error('unexpected esp32-s3 chip or flash capacity');
  const partitions: { label: string; offset: number; size: number }[] = [];
  let end = 0x9000;
  for (let p = 0x8000; p < 0x9000 && view.getUint16(p, true) === 0x50aa; p += 32) {
    const offset = view.getUint32(p + 4, true),
      size = view.getUint32(p + 8, true);
    const label = String.fromCharCode(...data.subarray(p + 12, p + 28)).split('\0')[0] ?? '';
    if (
      !/^[a-z0-9]+$/.test(label) ||
      !size ||
      offset < end ||
      offset + size > megabytes * 1024 * 1024
    )
      throw new Error('invalid esp32-s3 partition layout');
    partitions.push({ label, offset, size });
    end = offset + size;
  }
  const app = partitions.find((part) => part.label === 'app0');
  if (
    partitions.map((p) => p.label).join(',') !== 'nvs,otadata,app0,app1,spiffs,coredump' ||
    app?.offset !== 0x10000 ||
    data.byteLength > app.offset + app.size ||
    end !== megabytes * 1024 * 1024
  )
    throw new Error('unexpected companion partition map');
  return { flash_mib: megabytes, partitions };
}
const knownModel = (model: string) => {
  switch (model.toLowerCase().trim()) {
    case 'rak4631':
    case 'rak 4631':
      return 'rak4631';
    case 'heltec v3':
      return 'heltec v3';
    case 'heltec v4 oled':
    case 'heltec v4.3 oled':
      return 'heltec v4 oled';
    case 'heltec v4 tft':
    case 'heltec v4.3 tft':
      return 'heltec v4 tft';
    default:
      return undefined;
  }
};
export function inspectCompanionImage(
  name: string,
  bytes: Uint8Array,
  reportedModel?: string | null,
) {
  const verifyTarget = (board: string) => {
    if (reportedModel !== undefined && (!reportedModel || knownModel(reportedModel) !== board))
      throw new Error('release asset does not match the model reported by this companion');
  };
  if (name.startsWith('RAK_4631_')) {
    const image = inspectRakFirmware(name, bytes);
    verifyTarget(image.board);
    return image;
  }
  for (const board of boards)
    for (const mode of ['usb', 'ble'] as const) {
      if (name !== board.prefix + '_companion_radio_' + mode + suffix) continue;
      verifyTarget(board.name);
      const [size, expected] = board[mode];
      if (bytes.byteLength !== size) throw new Error('release asset size mismatch');
      const regions = inspectHeltecImage(bytes, board.flash);
      const digest = bytesToHex(sha256(bytes));
      if (digest !== expected) throw new Error('release asset sha-256 mismatch');
      return {
        board: board.name,
        release,
        transport: mode === 'ble' ? 'bluetooth' : 'usb',
        asset: name,
        bytes: size,
        sha256: digest,
        ...regions,
      };
    }
  throw new Error('select a cataloged heltec or rak4631 companion v1.19.0 release file');
}
export type InspectedCompanionImage = ReturnType<typeof inspectCompanionImage>;
