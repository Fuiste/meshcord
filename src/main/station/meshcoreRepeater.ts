import { createHash, randomInt } from 'node:crypto';

import { decodeCayenneLpp } from '../../shared/cayenneLpp';
import { parseRepeaterStatsFromStatusData } from '../../shared/meshcoreRepeaterStats';
import type { RepeaterCommand } from '../../shared/stationRepeater';
import { type Discovery, matchTrace, readDiscovery, traceRequest } from './meshcoreActivePath';
import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';
import { readMeshcoreContacts } from './meshcoreContacts';
import type { MeshcoreStationMessage } from './meshcoreFrames';
import { repeaterBinaryQueries } from './meshcoreRegions';

const failure = (
  message: string,
  code: 'unknown' | 'rejected' | 'invalid' | 'disconnected' = 'rejected',
) => new MeshcoreCompanionError({ code, message });
type Query = 'status' | 'telemetry' | 'cli' | 'discover' | 'trace';
interface Pending {
  peer: string;
  kind: Query;
  tag?: string;
  trace?: ReturnType<typeof traceRequest>;
  done: (result: Buffer | Error) => void;
}
export function repeaterLink(
  link: MeshcoreLink,
  exclusive: <T>(work: () => Promise<T>) => Promise<T>,
  role: (key: string) => string | undefined,
  invalidateRole: (key: string) => void,
) {
  const binary = repeaterBinaryQueries(link);
  let wait: Pending | undefined;
  const retired = new Set<string>();
  let nextTag = randomInt(1296);
  let usedTags = 0;
  const timers = new Map<string, number>();
  const paths = new Map<string, Discovery>();
  function accept(frame: Buffer) {
    if (binary.accept(frame)) return true;
    if (frame[0] === 0x89) {
      if (
        wait?.trace &&
        frame.length >= 12 &&
        frame.readUInt32LE(4) === wait.trace.tag &&
        frame.readUInt32LE(8) === wait.trace.auth
      )
        wait.done(Buffer.from(frame));
      return true;
    }
    if (frame[0] !== 0x87 && frame[0] !== 0x8b && frame[0] !== 0x8d) return false;
    if (
      wait?.kind ===
        (frame[0] === 0x87 ? 'status' : frame[0] === 0x8d ? 'discover' : 'telemetry') &&
      frame.length >= 8 &&
      frame.subarray(2, 8).toString('hex') === wait.peer.slice(0, 12)
    )
      wait.done(Buffer.from(frame.subarray(8)));
    return true;
  }
  function text(message: MeshcoreStationMessage) {
    if (
      message.kind !== 'direct' ||
      message.textType !== 1 ||
      wait?.kind !== 'cli' ||
      message.peerPrefix !== wait.peer.slice(0, 12) ||
      wait.tag === undefined ||
      !message.text.startsWith(wait.tag + '|')
    )
      return false;
    wait.done(Buffer.from(message.text.slice(3)));
    return true;
  }
  async function exchange(
    peer: string,
    request: Query | 'contactTelemetry',
    command?: string,
    trace?: ReturnType<typeof traceRequest>,
  ) {
    const contactTelemetry = request === 'contactTelemetry';
    const kind = request === 'contactTelemetry' ? 'telemetry' : request;
    const fence = kind + peer;
    if (retired.has(fence))
      throw failure('Reconnect the companion before retrying this untagged remote request');
    // Two-character firmware correlation tags are consumed once per session.
    if (kind === 'cli' && usedTags >= 1296)
      throw failure('Reconnect to begin a new remote CLI tag sequence');
    const tag = kind === 'cli' ? (nextTag++ % 1296).toString(36).padStart(2, '0') : undefined;
    if (tag) usedTags++;
    let complete: (value: Buffer | Error) => void = () => {};
    const reply = new Promise<Buffer | Error>((done) => {
      complete = done;
    });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const sent = await link.serialize(async () => {
        const peers = (await readMeshcoreContacts(link)).filter((p) =>
          p.publicKey.startsWith(peer.slice(0, 8)),
        );
        if (
          peers.length !== 1 ||
          peers[0].publicKey !== peer ||
          !(contactTelemetry ? [1, 4].includes(peers[0].type) : peers[0].type === 2)
        )
          throw failure('Select an unambiguous, compatible radio contact');
        if (!contactTelemetry && !role(peer))
          throw failure('Log in to the selected repeater first');
        wait = { peer, kind, tag, trace, done: complete };
        const identity = Buffer.from(peer, 'hex');
        let cmd: Buffer;
        if (kind === 'cli') {
          if (tag === undefined || command === undefined)
            throw failure('Missing remote setting command', 'invalid');
          // Each address has a monotonically increasing replay timestamp even on fast local fixtures.
          const seconds = Math.max(Math.floor(Date.now() / 1000), (timers.get(peer) ?? 0) + 1);
          timers.set(peer, seconds);
          cmd = Buffer.concat([
            Buffer.from([2, 1, 0, 0, 0, 0, 0]),
            identity.subarray(0, 6),
            Buffer.from(tag + '|' + command),
          ]);
          cmd.writeUInt32LE(seconds, 3);
        } else if (trace) cmd = trace.command;
        else
          cmd = Buffer.concat([
            kind === 'status'
              ? Buffer.from([27])
              : kind === 'discover'
                ? Buffer.from([52, 0])
                : Buffer.from([39, 0, 0, 0]),
            identity,
          ]);
        return link.request(cmd, (code) => code === 6, true);
      });
      if (sent.length < 10 || (trace && sent.readUInt32LE(2) !== trace.tag)) {
        retired.add(fence);
        throw failure('Companion omitted the remote request receipt', 'unknown');
      }
      // This firmware resets before it can send a CLI reply. The receipt is local acceptance only.
      if (kind === 'cli' && command === 'reboot') {
        invalidateRole(peer);
        return Buffer.alloc(0);
      }
      timeout = setTimeout(
        () => {
          if (kind !== 'cli' && kind !== 'trace') retired.add(fence);
          complete(failure('Node response timed out; remote outcome unknown', 'unknown'));
        },
        Math.min(120_000, Math.max(12_000, sent.readUInt32LE(6) + 5_000)),
      );
      const result = await reply;
      if (result instanceof Error) throw result;
      return result;
    } finally {
      if (timeout) clearTimeout(timeout);
      wait = undefined;
    }
  }
  async function inspect(peer: string, field: string) {
    const cmd = field === 'ver' || field === 'neighbors' ? field : 'get ' + field;
    const raw = (await exchange(peer, 'cli', cmd)).toString('utf8').trim();
    if (!raw || /^(?:unknown|error|err\b)/i.test(raw))
      throw failure('Repeater did not support this setting');
    const value = raw.replace(/^>\s*/, '');
    const revision = createHash('sha256')
      .update(JSON.stringify([peer, field, value]))
      .digest('hex');
    return { field, value, revision };
  }
  async function perform(cmd: RepeaterCommand) {
    const peer = cmd.peer_key;
    if (cmd.kind === 'repeater.regions')
      return {
        radio_id: cmd.radio_id,
        peer_key: peer,
        ...(await binary.readRegions(peer, paths.get(peer))),
      };
    if (cmd.kind === 'repeater.discover') {
      paths.delete(peer);
      const route = readDiscovery(await exchange(peer, 'discover'));
      paths.set(peer, route);
      return { observed_at: Date.now(), route };
    }
    if (cmd.kind === 'repeater.trace') {
      const route = paths.get(peer);
      if (!route) throw failure('Discover the current repeater route before tracing it');
      const request = traceRequest(peer, route);
      const result = matchTrace(await exchange(peer, 'trace', undefined, request), request);
      if (!result) throw failure('Uncorrelated trace response');
      return { observed_at: Date.now(), route, trace: result };
    }
    if (cmd.kind === 'repeater.status') {
      const data = await exchange(peer, 'status');
      if (data.length < 48) throw failure('Truncated repeater status reply');
      return { observed_at: Date.now(), stats: parseRepeaterStatsFromStatusData(data) };
    }
    if (cmd.kind === 'repeater.telemetry' || cmd.kind === 'node.telemetry') {
      const data = await exchange(
        peer,
        cmd.kind === 'node.telemetry' ? 'contactTelemetry' : 'telemetry',
      );
      return { observed_at: Date.now(), ...decodeCayenneLpp(data) };
    }
    if (role(peer) !== 'admin')
      throw failure('Administrator access is required for repeater settings');
    if (cmd.kind === 'repeater.access_list') return binary.readAccessList(peer);
    if (cmd.kind === 'repeater.reboot') {
      await exchange(peer, 'cli', 'reboot');
      return {
        observed_at: Date.now(),
        outcome: 'submitted',
        message: 'Companion accepted the reboot request. Remote restart is unconfirmed.',
      };
    }
    if (cmd.kind === 'repeater.advert' || cmd.kind === 'repeater.sync_clock') {
      const command = cmd.kind === 'repeater.advert' ? 'advert.zerohop' : 'clock sync';
      const reply = (await exchange(peer, 'cli', command)).toString('utf8').trim();
      if (!/^OK(?:$|[ ,.-])/i.test(reply))
        throw failure(reply || 'No confirmation from the repeater');
      return { observed_at: Date.now(), outcome: 'acknowledged', message: reply };
    }
    if (cmd.kind === 'repeater.get') return inspect(peer, cmd.field);
    if (cmd.kind !== 'repeater.set') throw failure('Unknown repeater query', 'invalid');
    const { field, value } = cmd;
    if (
      value.trim() !== value ||
      Buffer.byteLength(value) > 30 ||
      /[\p{Cc}|]/u.test(value) ||
      (field === 'flood.max' && (!/^\d{1,2}$/.test(value) || Number(value) > 64)) ||
      (field === 'loop.detect' && !['off', 'minimal', 'moderate', 'strict'].includes(value))
    )
      throw failure('Invalid repeater setting value', 'invalid');
    const current = await inspect(peer, field);
    if (current.revision !== cmd.expected_revision)
      throw failure('Repeater setting changed; inspect it again');
    const ack = (await exchange(peer, 'cli', 'set ' + field + ' ' + value)).toString('utf8').trim();
    if (!/^OK(?:$|[ ,.-])/i.test(ack)) throw failure('Repeater rejected the configuration request');
    try {
      const checked = await inspect(peer, field);
      if (checked.value !== value) throw failure('Readback mismatch');
      return { ...checked, state: 'verified' };
    } catch {
      // catch-no-log-ok The accepted remote write has a separate, uncertain readback outcome.
      throw failure('Repeater accepted the write; readback was inconclusive', 'unknown');
    }
  }
  return {
    accept,
    text,
    perform: (cmd: RepeaterCommand) => exclusive(() => perform(cmd)),
    close: () => {
      binary.close();
      wait?.done(failure('Radio disconnected during repeater exchange', 'unknown'));
    },
  };
}
