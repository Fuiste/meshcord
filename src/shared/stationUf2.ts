import { sha256 } from '@noble/hashes/sha2.js';

import { bytesToHex } from './hexBytes';

const applicationBase = 0x26000;
export const maxFirmwareFileBytes = 2 * 1024 * 1024;

/** Official companion-v1.19.0 release metadata, verified against both published assets. */
const assets = [
  {
    name: 'RAK_4631_companion_radio_usb-v1.19.0-a292187.uf2',
    transport: 'usb',
    bytes: 1005056,
    digest: 'bf5805dcd110494be295e88e3163104d802261455cdc882d3c586fad85ad49c8',
  },
  {
    name: 'RAK_4631_companion_radio_ble-v1.19.0-a292187.uf2',
    transport: 'bluetooth',
    bytes: 1023488,
    digest: 'da696259c5aa1c041948320559aeaa40759568603674e54ca1670ebe039183e2',
  },
] as const;

/** The two pinned upstream files contain sequential application-only nRF52840 flash blocks. */
export function inspectRakBlocks(bytes: Uint8Array) {
  if (bytes.byteLength < 512 || bytes.byteLength > maxFirmwareFileBytes || bytes.byteLength % 512)
    throw new Error('invalid uf2 file size');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (offset: number) => view.getUint32(offset, true);
  const blocks = bytes.byteLength / 512;
  for (let index = 0; index < blocks; index++) {
    const offset = index * 512;
    if (
      word(offset) !== 0x0a324655 ||
      word(offset + 4) !== 0x9e5d5157 ||
      word(offset + 508) !== 0x0ab16f30
    )
      throw new Error('invalid uf2 block markers');
    if (word(offset + 8) !== 0x2000 || word(offset + 28) !== 0xada52840)
      throw new Error('unsupported uf2 target or flags');
    if (
      word(offset + 12) !== applicationBase + 256 * index ||
      word(offset + 16) !== 256 ||
      word(offset + 20) !== index ||
      word(offset + 24) !== blocks
    )
      throw new Error('unexpected application block address or sequence');
  }
  const end = applicationBase + blocks * 256;
  const reset = word(36);
  if (
    end > 0xa2f00 ||
    word(32) !== 0x20040000 ||
    !(reset & 1) ||
    reset < applicationBase ||
    reset >= end
  )
    throw new Error('invalid application vector table or flash range');
  return { blocks, start_address: applicationBase, end_exclusive: end };
}

export function inspectRakFirmware(name: string, bytes: Uint8Array) {
  const asset = assets.find((item) => item.name === name);
  if (!asset) throw new Error('select a cataloged rak4631 companion v1.19.0 uf2 file');
  if (bytes.byteLength !== asset.bytes) throw new Error('release asset size mismatch');
  const regions = inspectRakBlocks(bytes);
  const digest = bytesToHex(sha256(bytes));
  if (digest !== asset.digest) throw new Error('release asset sha-256 mismatch');
  return {
    board: 'rak4631',
    release: '1.19.0',
    transport: asset.transport,
    asset: asset.name,
    bytes: asset.bytes,
    sha256: digest,
    ...regions,
  };
}

export function inspectRakBootloader(contents: string) {
  if (contents.length > 4096 || /[^\t\n\r -~]/.test(contents))
    throw new Error('invalid uf2 bootloader description');
  const lines = contents.split(/\r?\n/);
  const version = /^UF2 Bootloader (0\.4\.[234])(?:\s|$)/.exec(lines[0] ?? '')?.[1];
  const field = (label: string) => {
    const values = lines.filter((line) => line.startsWith(label + ':'));
    return values.length === 1 ? values[0]?.slice(label.length + 1).trim() : undefined;
  };
  if (
    !version ||
    field('Model') !== 'WisBlock RAK4631 Board' ||
    field('Board-ID') !== 'WisBlock-RAK4631-Board' ||
    field('SoftDevice') !== 'S140 6.1.1'
  )
    throw new Error('bootloader does not identify a supported rak4631 and softdevice');
  return { board_id: 'WisBlock-RAK4631-Board', bootloader: version, softdevice: 'S140 6.1.1' };
}
