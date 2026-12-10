import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { createServer, type Socket } from 'node:net';

import type { AdvertImportMode, SignedAdvertFixture } from './signed-advert';

/** Local companion protocol fixture: real Electron TCP/SDK/DB path, no radio or RF. */
export async function startMeshcoreRadio(selfId = 171) {
  const sockets = new Set<Socket>();
  const commands: number[] = [];
  const sentScopes: string[] = [];
  let transientScope = 'default',
    dropScopeReset = false,
    denyScope = false;
  const channelSends: { channel: number; timestamp: number; text: string }[] = [];
  const directSends: { prefix: string; text: string }[] = [];
  const chatContacts = new Map<string, string>();
  const peerFlags = new Map<string, number>();
  const permissionWrites: Buffer[] = [];
  const signedAdverts = new Map<string, { advert: SignedAdvertFixture; mode: AdvertImportMode }>();
  const importedContacts = new Map<string, Buffer>();
  const offeredContacts = new Set<string>();
  const advertImports: Buffer[] = [];
  const advertSaves: Buffer[] = [];
  let savedWifi = '',
    wifiReads = 0,
    supportsWifiRead = true;
  let wifiClears = 0;
  const repeaterKeys = new Set<string>();
  const sensorKeys = new Set<string>();
  const repeaterPath = new Map<string, number>();
  let becomeRepeaterAfterLookup: string | null = null;
  const remoteSettings = new Map<string, string>([
    ['name', 'Fixture Ridge'],
    ['flood.max', '5'],
    ['loop.detect', 'minimal'],
    ['ver', 'fixture 1.18'],
    ['neighbors', 'dead0011:8:-17\ndead0022:90:0'],
  ]);
  const contactPositions = new Map<string, Buffer>();
  let contactCapacity = 200;
  const channelCapacity = 40;
  let channels = ['Zulu', 'Alpha', 'Beta'];
  let rooms = ['Zulu Room', 'Alpha Room'];
  let failChannelRead = false;
  let stallContacts = false;
  const roomKeys = new Map<string, number>();
  let roomGrants = true;
  const roomPositions = new Map<string, Buffer>();
  let failChannelSave = false;
  let holdChannelSaves = false;
  const pendingSaves: (() => void)[] = [];
  const inbox: Buffer[] = [];
  const firmwareValues = new Map<string, string>([
    ['tz.offset', '0'],
    ['af', '1'],
    ['cad', 'on'],
    ['wifi.enabled', '0'],
    ['wifi.ssid', '(not set)'],
    ['notify.enabled', 'on'],
    ['notify.sound', 'on'],
    ['retry.preset', 'mobile'],
    ['direct.retry.count', '3'],
  ]);
  const secrets = new Map<number, Buffer>();
  const statsReplies = new Map<number, Buffer>();
  let routeReady = false;
  const mediaSends: { channel: number | null; bytes: Buffer }[] = [];
  const text = (value: string, length: number) => {
    const bytes = Buffer.alloc(length);
    bytes.write(value, 0, length - 1);
    return bytes;
  };
  const u32 = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
  };
  const publicKey = (id: number) => {
    const key = Buffer.alloc(32);
    key.writeUInt32LE(id);
    return key;
  };
  const channelMessage = (channel: number, body: string, timestamp: number) =>
    Buffer.concat([Buffer.from([8, channel, 0xff, 0]), u32(timestamp), Buffer.from(body)]);
  let repeat = true,
    pathWidth = 0,
    clock = 0;
  let contactFlags = 0x80,
    contactHops = 2,
    scope: Buffer = Buffer.alloc(0);
  let self = Buffer.concat([
    Buffer.from([5, 1, 22, 22]),
    publicKey(selfId),
    Buffer.alloc(12),
    u32(902000), // Companion SELF_INFO reports frequency in kHz and bandwidth in Hz.
    u32(250000),
    Buffer.from([10, 5]),
    Buffer.from('Test Radio'),
  ]);
  const fixtureIdentities = new Map<string, Buffer>();
  let dropIdentityReceipt = false;
  function useFixtureIdentity(seedByte: number) {
    const seed = Buffer.alloc(32, seedByte);
    const privateKey = createPrivateKey({
      format: 'der',
      type: 'pkcs8',
      key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]),
    });
    const key = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).subarray(-32);
    const scalar = createHash('sha512').update(seed).digest();
    scalar[0] &= 248;
    scalar[31] = (scalar[31] & 63) | 64;
    fixtureIdentities.set(key.toString('hex'), scalar);
    key.copy(self, 4);
    return key.toString('hex');
  }
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', (err: NodeJS.ErrnoException) => {
      const code = err.code;
      if (code === 'ECONNRESET' || code === 'EPIPE' || code === 'ECONNABORTED') return;
      console.error('[meshcore-radio] unexpected socket error', err);
    });
    socket.on('close', () => sockets.delete(socket));
    let buffer = Buffer.alloc(0);
    const send = (payload: Buffer) => {
      if (socket.destroyed || !socket.writable) return;
      const header = Buffer.from([0x3e, payload.length & 255, payload.length >> 8]);
      socket.write(Buffer.concat([header, payload]));
    };
    const receive = (command: Buffer) => {
      commands.push(command[0]);
      switch (command[0]) {
        case 66: {
          const tag = command.toString('utf8', 1, 3),
            setting = command.toString('utf8', 4);
          const requested = setting.split(' ')[1];
          const key = requested === 'notify' ? 'notify.enabled' : requested;
          if (setting === 'get wifi.pwd') {
            wifiReads++;
            send(
              Buffer.concat([
                Buffer.from([29]),
                Buffer.from(tag + '|' + (supportsWifiRead ? '> ' + savedWifi : 'Unknown command')),
              ]),
            );
            break;
          }
          if (setting.startsWith('set wifi.pwd ')) {
            savedWifi = setting.slice('set wifi.pwd '.length);
            send(
              Buffer.concat([
                Buffer.from([29]),
                Buffer.from(tag + '|> wifi.pwd updated (reboot to apply)'),
              ]),
            );
            break;
          }
          if (setting === 'set wifi.clear') {
            savedWifi = '';
            firmwareValues.set('wifi.ssid', '(not set)');
            wifiClears++;
            send(
              Buffer.concat([
                Buffer.from([29]),
                Buffer.from(tag + '|> wifi config cleared (reboot to apply)'),
              ]),
            );
            break;
          }
          if (setting.startsWith('get ') && firmwareValues.has(key)) {
            send(
              Buffer.concat([
                Buffer.from([29]),
                Buffer.from(tag + '|> ' + (firmwareValues.get(key) ?? '')),
              ]),
            );
            break;
          }
          if (
            setting.startsWith('set ') &&
            (firmwareValues.has(key) || key === 'pin' || key === 'wifi.pwd')
          ) {
            const value = setting.slice(5 + key.length);
            if (key !== 'pin' && key !== 'wifi.pwd') firmwareValues.set(key, value);
            send(
              Buffer.concat([
                Buffer.from([29]),
                Buffer.from(tag + '|> ' + key + ' is now ' + value),
              ]),
            );
            break;
          }
          const value =
            setting === 'get radio2'
              ? '> 903,250,10,5,rxtx'
              : setting === 'get radio2.cross' || setting === 'get mediamesh.share'
                ? '> off'
                : setting === 'get tx.media'
                  ? routeReady
                    ? '> tx.media radio2; active=radio2'
                    : '> tx.media radio1; active=radio1'
                  : 'Unknown command';
          send(Buffer.concat([Buffer.from([29]), Buffer.from(tag + '|' + value)]));
          break;
        }
        case 62:
          mediaSends.push({ channel: command[1], bytes: Buffer.from(command.subarray(5)) });
          send(Buffer.from([0]));
          break;
        case 25:
          mediaSends.push({ channel: null, bytes: Buffer.from(command.subarray(2 + command[1])) });
          send(Buffer.from([0]));
          break;
        case 18: {
          advertImports.push(Buffer.from(command));
          const entry = [...signedAdverts.values()].find(({ advert }) =>
            command.subarray(1).equals(advert.packet),
          );
          if (!entry || entry.mode === 'denied') {
            send(Buffer.from([1, 1]));
            break;
          }
          const { advert, mode } = entry;
          if (mode === 'auto') {
            const row = Buffer.from(advert.row);
            row[0] = 3;
            importedContacts.set(advert.key, row);
            chatContacts.set(advert.key, advert.name);
          }
          send(Buffer.from([0]));
          if (mode !== 'no-push' && mode !== 'auto') {
            offeredContacts.add(advert.key);
            send(advert.row);
          }
          break;
        }
        case 30: {
          const key = command.subarray(1, 33);
          const id = key.toString('hex');
          const imported = importedContacts.get(id);
          if (imported) {
            send(imported);
            break;
          }
          const room = Array.from(roomKeys).find(([, id]) => publicKey(id).equals(key))?.[0];
          const name = room ?? chatContacts.get(key.toString('hex'));
          if (!name) send(Buffer.from([1, 2]));
          else
            send(
              Buffer.concat([
                Buffer.from([3]),
                key,
                Buffer.from([
                  room ? 3 : repeaterKeys.has(id) ? 2 : sensorKeys.has(id) ? 4 : 1,
                  peerFlags.get(id) ?? 0,
                  repeaterPath.get(id) ?? 0,
                ]),
                Buffer.alloc(64),
                text(name, 32),
                u32(123456),
                (room ? roomPositions.get(room) : contactPositions.get(id)) ?? Buffer.alloc(8),
                u32(654321),
              ]),
            );
          if (becomeRepeaterAfterLookup === key.toString('hex')) {
            repeaterKeys.add(becomeRepeaterAfterLookup);
            becomeRepeaterAfterLookup = null;
          }
          break;
        }
        case 9: {
          const key = command.subarray(1, 33);
          const id = key.toString('hex');
          const offered = signedAdverts.get(id);
          if (offered && offeredContacts.has(id) && !importedContacts.has(id)) {
            advertSaves.push(Buffer.from(command));
            const metadata = command.subarray(1);
            if (
              (command.length !== 144 && command.length !== 148) ||
              !metadata.equals(offered.advert.row.subarray(1, command.length))
            ) {
              send(Buffer.from([1, 1]));
              break;
            }
            if (offered.mode !== 'missing-readback') {
              const row = Buffer.from(offered.advert.row);
              row[0] = 3;
              importedContacts.set(id, row);
              chatContacts.set(id, offered.advert.name);
            }
            send(Buffer.from([0]));
            break;
          }
          const known =
            chatContacts.has(id) || [...roomKeys.values()].some((n) => publicKey(n).equals(key));
          if (!known || command.length !== 144) send(Buffer.from([1, 2]));
          else {
            permissionWrites.push(Buffer.from(command));
            peerFlags.set(id, command[34]);
            send(Buffer.from([0]));
          }
          break;
        }
        case 1:
          send(self);
          break;
        case 8:
          self = Buffer.concat([self.subarray(0, 58), command.subarray(1)]);
          send(Buffer.from([0]));
          break;
        case 38:
          self[47] = command[1];
          if (command.length >= 3) self[46] = command[2];
          if (command.length >= 4) self[45] = command[3];
          if (command.length >= 5) self[44] = command[4];
          send(Buffer.from([0]));
          break;
        case 58:
          contactFlags = command[1];
          if (command.length >= 3) contactHops = command[2];
          send(Buffer.from([0]));
          break;
        case 59:
          send(Buffer.from([25, contactFlags, contactHops]));
          break;
        case 63:
          scope = Buffer.from(command.subarray(1));
          send(Buffer.from([0]));
          break;
        case 64:
          send(Buffer.concat([Buffer.from([28]), scope]));
          break;
        case 11:
          command.copy(self, 48, 1, 11);
          repeat = Boolean(command[11]);
          send(Buffer.from([0]));
          break;
        case 12:
          self[2] = command[1];
          send(Buffer.from([0]));
          break;
        case 14:
          command.copy(self, 36, 1, 9);
          send(Buffer.from([0]));
          break;
        case 61:
          pathWidth = command[2];
          send(Buffer.from([0]));
          break;
        case 6:
          clock = command.readUInt32LE(1);
          send(Buffer.from([0]));
          break;
        case 7:
          send(Buffer.from([0]));
          break;
        case 22:
          send(
            Buffer.concat([
              Buffer.from([13, 14, contactCapacity / 2, channelCapacity, 0, 0, 0, 0]),
              text('2026-10-27', 12),
              text('E2E Radio', 40),
              text('1.18.0', 20),
              Buffer.from([Number(repeat), pathWidth]),
            ]),
          );
          break;
        case 4:
          if (stallContacts) break;
          send(Buffer.concat([Buffer.from([2]), u32(rooms.length + chatContacts.size)]));
          for (const [id, name] of chatContacts) {
            const imported = importedContacts.get(id);
            if (imported) {
              send(imported);
              continue;
            }
            send(
              Buffer.concat([
                Buffer.from([3]),
                Buffer.from(id, 'hex'),
                Buffer.from([
                  repeaterKeys.has(id) ? 2 : sensorKeys.has(id) ? 4 : 1,
                  peerFlags.get(id) ?? 0,
                  0,
                ]),
                Buffer.alloc(64),
                text(name, 32),
                u32(Math.floor(Date.now() / 1000)),
                contactPositions.get(id) ?? Buffer.alloc(8),
                u32(0),
              ]),
            );
          }
          for (const name of rooms) {
            if (!roomKeys.has(name)) roomKeys.set(name, 192 + roomKeys.size);
            send(
              Buffer.concat([
                Buffer.from([3]),
                publicKey(roomKeys.get(name)!),
                Buffer.from([
                  3,
                  peerFlags.get(publicKey(roomKeys.get(name)!).toString('hex')) ?? 0,
                  0,
                ]),
                Buffer.alloc(64),
                text(name, 32),
                u32(Math.floor(Date.now() / 1000)),
                roomPositions.get(name) ?? Buffer.alloc(8),
                u32(Math.floor(Date.now() / 1000)),
              ]),
            );
          }
          send(Buffer.concat([Buffer.from([4]), u32(0)]));
          break;
        case 26: {
          const key = command.subarray(1, 33);
          send(Buffer.concat([Buffer.from([6, 0]), key.subarray(0, 4), u32(2000)]));
          if (roomGrants) {
            const password = command.toString('utf8', 33);
            const role =
              password === ''
                ? 1
                : password === 'fixture-writer'
                  ? 2
                  : password === 'fixture-admin'
                    ? 3
                    : 0;
            send(
              role
                ? Buffer.concat([
                    Buffer.from([0x85, 0]),
                    key.subarray(0, 6),
                    u32(0),
                    Buffer.from([role, 14]),
                  ])
                : Buffer.concat([Buffer.from([0x86, 0]), key.subarray(0, 6)]),
            );
          }
          break;
        }
        case 29:
          send(Buffer.from([0]));
          break;
        case 2:
          if (command[1] === 1) {
            const prefix = command.subarray(7, 13);
            const tag = command.toString('utf8', 13, 16),
              cmd = command.toString('utf8', 16);
            const [verb, field, ...words] = cmd.split(' ');
            send(Buffer.concat([Buffer.from([6, 0]), u32(0), u32(1000)]));
            if (verb === 'reboot') break;
            const answer =
              cmd === 'advert.zerohop'
                ? 'OK - zerohop advert sent'
                : cmd === 'clock sync'
                  ? 'OK - clock set'
                  : verb === 'set' && remoteSettings.has(field)
                    ? (remoteSettings.set(field, words.join(' ')), 'OK')
                    : remoteSettings.has(field ?? verb)
                      ? '> ' + (remoteSettings.get(field ?? verb) ?? '')
                      : 'Unknown command';
            send(
              Buffer.concat([
                Buffer.from([7]),
                prefix,
                Buffer.from([0xff, 1]),
                u32(1),
                Buffer.from(tag + answer),
              ]),
            );
            break;
          }
          directSends.push({
            prefix: command.subarray(7, 13).toString('hex'),
            text: command.subarray(13).toString('utf8'),
          });
          send(Buffer.concat([Buffer.from([6, 0]), u32(directSends.length), u32(2000)]));
          break;
        case 3:
          sentScopes.push(transientScope);
          channelSends.push({
            channel: command[2],
            timestamp: command.readUInt32LE(3),
            text: command.subarray(7).toString('utf8'),
          });
          send(Buffer.from([0]));
          break;
        case 54:
          if (denyScope) {
            send(Buffer.from([1, 4]));
            break;
          }
          if (command.length === 2 && command[1] === 0 && dropScopeReset) {
            dropScopeReset = false;
            socket.destroy();
            break;
          }
          transientScope =
            command[1] === 1
              ? 'unscoped'
              : command.length === 18
                ? command.subarray(2).toString('hex')
                : 'default';
          send(Buffer.from([0]));
          break;
        case 31: {
          const index = command[1];
          if (failChannelRead) send(Buffer.from([1, 4]));
          else if (index >= channelCapacity) send(Buffer.from([1, 2]));
          else
            send(
              Buffer.concat([
                Buffer.from([18, index]),
                text(channels[index] ?? '', 32),
                secrets.get(index) ?? Buffer.alloc(16, channels[index] ? index + 1 : 0),
              ]),
            );
          break;
        }
        case 32: {
          const save = () => {
            if (failChannelSave) {
              send(Buffer.from([1, 4]));
              return;
            }
            const index = command[1];
            if (index >= channelCapacity) {
              send(Buffer.from([1, 2]));
              return;
            }
            const name = command.subarray(2, 34).toString().split('\0')[0];
            // splice, not an indexed write: CodeQL reads an index taken from socket bytes as a
            // remote property name. Unsaved slots below it read back as empty channels.
            while (channels.length < index) channels.push('');
            channels.splice(index, 1, name);
            secrets.set(index, Buffer.from(command.subarray(34, 50)));
            send(Buffer.from([0]));
          };
          if (holdChannelSaves) pendingSaves.push(save);
          else save();
          break;
        }
        case 23:
          {
            const identity = fixtureIdentities.get(self.subarray(4, 36).toString('hex'));
            send(identity ? Buffer.concat([Buffer.from([14]), identity]) : Buffer.from([15]));
          }
          break;
        case 24: {
          const owner = Array.from(fixtureIdentities).find(([, bytes]) =>
            command.subarray(1).equals(bytes),
          )?.[0];
          if (!owner) {
            send(Buffer.from([1, 6]));
            break;
          }
          Buffer.from(owner, 'hex').copy(self, 4);
          if (dropIdentityReceipt) {
            dropIdentityReceipt = false;
            socket.destroy();
          } else send(Buffer.from([0]));
          break;
        }
        case 10:
          send(inbox.shift() ?? Buffer.from([10]));
          break;
        case 5:
          send(Buffer.concat([Buffer.from([9]), u32(clock || Math.floor(Date.now() / 1000))]));
          break;
        case 20:
          send(Buffer.from([12, 0x68, 0x10]));
          break;
        case 56:
          send(
            statsReplies.get(command[1]) ??
              Buffer.concat([
                Buffer.from([24, command[1]]),
                Buffer.alloc(command[1] === 0 ? 9 : command[1] === 1 ? 12 : 24),
              ]),
          );
          break;
        case 50: {
          if (
            !repeaterKeys.has(command.subarray(1, 33).toString('hex')) ||
            !command.subarray(33).equals(Buffer.from([5, 0, 0]))
          ) {
            send(Buffer.from([1, 2]));
            break;
          }
          send(Buffer.concat([Buffer.from([6, 1]), u32(901), u32(1000)]));
          send(Buffer.concat([Buffer.from([0x8c, 0]), u32(900), Buffer.alloc(7)]));
          send(
            Buffer.concat([Buffer.from([0x8c, 0]), u32(901), Buffer.from('11000000000003', 'hex')]),
          );
          break;
        }
        case 57: {
          const peer = command.subarray(1, 33);
          const expectedReturn =
            repeaterPath.get(peer.toString('hex')) === 1
              ? Buffer.from([0x41, 0x21, 0x22])
              : Buffer.from([0]);
          if (
            !repeaterKeys.has(peer.toString('hex')) ||
            command[33] !== 1 ||
            !command.subarray(34).equals(expectedReturn)
          ) {
            send(Buffer.from([1, 2]));
            break;
          }
          send(Buffer.concat([Buffer.from([6, 0]), u32(725), u32(1000)]));
          const push = (tag: number, regions: string) =>
            Buffer.concat([Buffer.from([0x8c, 0]), u32(tag), u32(1234), Buffer.from(regions)]);
          send(push(0, 'wrong'));
          send(push(888, 'wrong'));
          send(push(725, '*,valley,#ridge,valley,$private'));
          break;
        }
        case 52: {
          const key = command.subarray(2);
          if (command[1] !== 0 || !repeaterKeys.has(key.toString('hex'))) {
            send(Buffer.from([1, 2]));
            break;
          }
          send(Buffer.concat([Buffer.from([6, 0]), u32(321), u32(1000)]));
          const data = Buffer.from([0x41, 0x11, 0x12, 0x41, 0x21, 0x22]);
          send(Buffer.concat([Buffer.from([0x8d, 0]), Buffer.alloc(6, 0xff), data]));
          send(Buffer.concat([Buffer.from([0x8d, 0]), key.subarray(0, 6), data]));
          break;
        }
        case 36: {
          const path = command.subarray(10);
          send(Buffer.concat([Buffer.from([6, 0]), command.subarray(1, 5), u32(1000)]));
          const response = Buffer.concat([
            Buffer.from([0x89, 0, path.length, command[9]]),
            command.subarray(1, 9),
            path,
            Buffer.from([-6, 28, 25, 32]),
          ]);
          const wrong = Buffer.from(response);
          wrong[4] ^= 0xff;
          send(wrong);
          send(response);
          break;
        }
        case 27:
        case 39: {
          const key = command.subarray(command[0] === 27 ? 1 : 4);
          if (!(command[0] === 39 ? chatContacts : repeaterKeys).has(key.toString('hex'))) {
            send(Buffer.from([1, 2]));
            break;
          }
          const stats = Buffer.alloc(48);
          stats.writeUInt16LE(4180);
          stats.writeInt16LE(-114, 4);
          stats.writeUInt32LE(86400, 20);
          const data =
            command[0] === 27
              ? stats
              : sensorKeys.has(key.toString('hex'))
                ? Buffer.from([7, 121, 0xff, 0xe0, 12, 103, 0, 93])
                : Buffer.from([0, 116, 1, 162, 1, 103, 0, 187]);
          const header = Buffer.from([command[0] === 27 ? 0x87 : 0x8b, 0]);
          send(Buffer.concat([Buffer.from([6, 0]), u32(123), u32(1000)]));
          send(Buffer.concat([header, Buffer.alloc(6, 0xff), Buffer.alloc(data.length)]));
          send(Buffer.concat([header, key.subarray(0, 6), data]));
          break;
        }
        default:
          send(Buffer.from([0]));
          break;
      }
    };
    socket.on('data', (data) => {
      buffer = Buffer.concat([buffer, typeof data === 'string' ? Buffer.from(data) : data]);
      while (buffer.length >= 3) {
        const length = buffer.readUInt16LE(1);
        if (buffer.length < length + 3) break;
        const payload = buffer.subarray(3, length + 3);
        buffer = buffer.subarray(length + 3);
        receive(payload);
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture failed to listen');
  return {
    port: address.port,
    commands,
    advertImports,
    advertSaves,
    registerSignedAdvert(advert: SignedAdvertFixture, mode: AdvertImportMode = 'manual') {
      signedAdverts.set(advert.key, { advert, mode });
    },
    unplug() {
      for (const socket of sockets) socket.destroy();
    },
    queueChannel(slot: number, body: string, timestamp = Math.floor(Date.now() / 1000)) {
      inbox.push(channelMessage(slot, body, timestamp));
    },
    useFixtureIdentity,
    loseNextIdentityReceipt() {
      dropIdentityReceipt = true;
    },
    mediaSends,
    setMediaRoute(value: boolean) {
      routeReady = value;
    },
    receiveMedia(
      channel: number | null,
      bytes: Uint8Array,
      rx?: { profile: 'primary' | 'radio2'; snrDb: number },
    ) {
      const marker = rx ? (rx.profile === 'radio2' ? 0xa1 : 0xa0) : 0;
      const snr = rx ? Math.round(rx.snrDb * 4) : 12;
      const payload = Buffer.concat([
        channel === null
          ? Buffer.from([0x84, snr, 0xb0, marker])
          : Buffer.from([27, snr, marker, 0, channel, 255, 0x43, 0x56, bytes.length]),
        bytes,
      ]);
      const header = Buffer.from([0x3e, payload.length & 255, payload.length >>> 8]);
      for (const socket of sockets)
        if (!socket.destroyed && socket.writable) socket.write(Buffer.concat([header, payload]));
    },
    setStatsReply(type: number, reply: Buffer) {
      statsReplies.set(type, reply);
    },
    sentScopes,
    rejectScope(value: boolean) {
      denyScope = value;
    },
    dropNextScopeReset() {
      dropScopeReset = true;
    },
    channelSends,
    directSends,
    setRepeaterOutbound(key: string, path: number) {
      repeaterPath.set(key, path);
    },
    addRepeater(id: number, name: string) {
      const key = publicKey(id).toString('hex');
      repeaterKeys.add(key);
      chatContacts.set(key, name);
      return key;
    },
    addSensor(id: number, name: string) {
      const key = publicKey(id).toString('hex');
      sensorKeys.add(key);
      chatContacts.set(key, name);
      return key;
    },
    setPeerFlags(key: string, flags: number) {
      peerFlags.set(key, flags);
    },
    permissionWrites,
    get wifiReads() {
      return wifiReads;
    },
    setWifiRevealSupport(supported: boolean) {
      supportsWifiRead = supported;
    },
    get wifiClears() {
      return wifiClears;
    },
    becomeRepeaterAfterNextLookup(key: string) {
      becomeRepeaterAfterLookup = key;
    },
    addChatContact(id: number, name: string) {
      const key = publicKey(id).toString('hex');
      chatContacts.set(key, name);
      return key;
    },
    setContactPosition(key: string, lat: number, lon: number) {
      const coords = Buffer.alloc(8);
      coords.writeInt32LE(Math.round(lat * 1e6), 0);
      coords.writeInt32LE(Math.round(lon * 1e6), 4);
      contactPositions.set(key, coords);
    },
    addChatContactKey(key: string, name: string) {
      chatContacts.set(key, name);
    },
    confirmDirect(ackCode: number, roundTripMs: number) {
      const frame = Buffer.concat([
        Buffer.from([0x3e, 9, 0, 0x82]),
        u32(ackCode),
        u32(roundTripMs),
      ]);
      for (const socket of sockets) if (!socket.destroyed && socket.writable) socket.write(frame);
    },
    receiveDirect(
      id: number,
      body: string,
      roomAuthor?: number,
      timestamp = Math.floor(Date.now() / 1000),
    ) {
      const payload = Buffer.concat([
        Buffer.from([7]),
        publicKey(id).subarray(0, 6),
        Buffer.from([0xff, roomAuthor == null ? 0 : 2]),
        u32(timestamp),
        roomAuthor == null ? Buffer.alloc(0) : publicKey(roomAuthor).subarray(0, 4),
        Buffer.from(body),
      ]);
      const frame = Buffer.concat([
        Buffer.from([0x3e, payload.length & 255, payload.length >> 8]),
        payload,
      ]);
      for (const socket of sockets) if (!socket.destroyed && socket.writable) socket.write(frame);
    },
    setRoomPosition(name: string, lat: number, lon: number) {
      const coords = Buffer.alloc(8);
      coords.writeInt32LE(Math.round(lat * 1_000_000), 0);
      coords.writeInt32LE(Math.round(lon * 1_000_000), 4);
      roomPositions.set(name, coords);
    },
    deferRoomLogins(value: boolean) {
      roomGrants = !value;
    },
    receiveChannel: (
      channel: number,
      body: string,
      timestamp = Math.floor(Date.now() / 1000),
      reception?: { snr: number; hops: number },
    ) => {
      const payload = reception
        ? Buffer.concat([
            Buffer.from([17, reception.snr * 4, 0, 0, channel, reception.hops, 0]),
            u32(timestamp),
            Buffer.from(body),
          ])
        : channelMessage(channel, body, timestamp);
      const header = Buffer.from([0x3e, payload.length & 255, payload.length >> 8]);
      const frame = Buffer.concat([header, payload]);
      for (const socket of sockets) {
        if (!socket.destroyed && socket.writable) socket.write(frame);
      }
    },
    setChats: (nextChannels: string[], nextRooms: string[]) => {
      channels = [...nextChannels];
      secrets.clear();
      rooms = nextRooms;
    },
    setContactStall(stall: boolean) {
      stallContacts = stall;
    },
    setContactCapacity(capacity: number) {
      contactCapacity = capacity;
    },
    setReadFailure: (value: boolean) => {
      failChannelRead = value;
    },
    setSaveFailure: (value: boolean) => {
      failChannelSave = value;
    },
    holdSaves: (value: boolean) => {
      holdChannelSaves = value;
      if (!value)
        pendingSaves.splice(0).forEach((save) => {
          save();
        });
    },
    getChannel: (index: number) => ({ name: channels[index], secret: secrets.get(index) }),
    setChannel(index: number, name: string, key: Buffer) {
      channels[index] = name;
      secrets.set(index, Buffer.from(key));
    },
    /** Push an RF packet the radio "heard" (companion push 0x88: SNR x4, RSSI, raw bytes). */
    pushRxLog: (raw: Buffer, snr = 6, rssi = -80) => {
      const signal = Buffer.alloc(2);
      signal.writeInt8(Math.round(snr * 4), 0);
      signal.writeInt8(rssi, 1);
      const payload = Buffer.concat([Buffer.from([0x88]), signal, raw]);
      const header = Buffer.from([0x3e, payload.length & 255, payload.length >> 8]);
      const frame = Buffer.concat([header, payload]);
      for (const socket of sockets) {
        if (!socket.destroyed && socket.writable) socket.write(frame);
      }
    },
    close: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      await new Promise<void>((resolve) =>
        server.close(() => {
          resolve();
        }),
      );
    },
  };
}
