import {
  boardDirectoryKey,
  type BoardHost,
  boardSessionKey,
  DEFAULT_BOARD_HOST,
  legacyBoardKey,
  loadBoardHosts,
  parseBoardHost,
} from './cascadiaBoardHosts';
import { currentMeshcordRadioScope, isMeshcordRadioScope } from './meshcordRadioScope';

const hostPrefix = 'mesh-client:board-hosts:v1:';
const cachePrefix = 'mesh-client:board-cache:v2:';
const oldPrefix = 'mesh-client:cascadia-board:v1:';
const ownerKey = (source: string) =>
  'meshcord:associated-board-archive:' + encodeURIComponent(source);

export const boardCacheKey = (scope: string, host: BoardHost) =>
  host.publicKey === DEFAULT_BOARD_HOST.publicKey
    ? legacyBoardKey(scope)
    : cachePrefix + boardSessionKey(scope, host);

interface Entry {
  source: string;
  host?: BoardHost;
}
function archiveEntry(key: string): Entry | undefined {
  if (key.startsWith(hostPrefix)) {
    return { source: decodeURIComponent(key.slice(hostPrefix.length).replace(/:active$/, '')) };
  }
  const withoutWrites = key.replace(/:writes$/, '');
  if (
    withoutWrites.startsWith(oldPrefix) &&
    withoutWrites.endsWith(':' + DEFAULT_BOARD_HOST.publicKey)
  ) {
    return {
      source: withoutWrites.slice(oldPrefix.length, -(1 + DEFAULT_BOARD_HOST.publicKey.length)),
      host: DEFAULT_BOARD_HOST,
    };
  }
  if (!withoutWrites.startsWith(cachePrefix)) return;
  const row: unknown = JSON.parse(withoutWrites.slice(cachePrefix.length));
  if (
    !Array.isArray(row) ||
    row[0] !== 'meshcore' ||
    typeof row[1] !== 'string' ||
    typeof row[2] !== 'string' ||
    row[3] !== 'cc1'
  )
    return;
  return { source: row[1], host: parseBoardHost(row[2], '', 'cc1') };
}

/** Historical renderer slots have no durable radio key. Keep them available offline until linked. */
export function boardArchives(storage: Storage, activeScope: string) {
  const scopes = new Map<string, Map<string, BoardHost>>();
  for (let index = 0; index < storage.length; index++) {
    let entry: Entry | undefined;
    try {
      entry = archiveEntry(storage.key(index) ?? '');
    } catch {
      // catch-no-log-ok Ignore only the malformed stored key when listing other archives.
      continue;
    }
    if (!entry || entry.source === activeScope || storage.getItem(ownerKey(entry.source))) continue;
    const hosts = scopes.get(entry.source) ?? new Map<string, BoardHost>();
    if (entry.host) hosts.set(entry.host.publicKey, entry.host);
    scopes.set(entry.source, hosts);
  }
  return [...scopes]
    .map(([source, hosts]) => {
      for (const host of loadBoardHosts(source, source)) hosts.set(host.publicKey, host);
      return { source, hosts: [...hosts.values()] };
    })
    .filter((archive) => archive.hosts.length > 0);
}

function readJournal(raw: string | null): Record<string, string> {
  if (!raw) return {};
  const value: unknown = JSON.parse(raw);
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !Object.entries(value).every(
      ([rid, cmd]) => /^[a-f0-9]{12}$/.test(rid) && typeof cmd === 'string',
    )
  ) {
    throw new Error('the saved board write journal is unreadable');
  }
  return value as Record<string, string>;
}

export function archivedWriteCount(storage: Storage, source: string, host: BoardHost) {
  try {
    return Object.keys(readJournal(storage.getItem(boardCacheKey(source, host) + ':writes')))
      .length;
  } catch {
    // catch-no-log-ok Show an unreadable journal in the archive. Association refuses that journal.
    return undefined;
  }
}

export function associateBoardArchive(
  slot: string,
  source: string,
  storage: Storage = localStorage,
) {
  const target = currentMeshcordRadioScope(slot);
  if (!target || isMeshcordRadioScope(source) || storage.getItem(ownerKey(source)))
    throw new Error('reconnect the radio that owns this history');
  const archive = boardArchives(storage, target).find((archive) => archive.source === source);
  if (!archive) throw new Error('this board archive is unavailable');
  const hosts = new Map(loadBoardHosts(slot, target).map((host) => [host.publicKey, host]));
  const writes = new Map<string, string>();
  for (const host of archive.hosts) {
    if (!hosts.has(host.publicKey)) hosts.set(host.publicKey, host);
    const from = boardCacheKey(source, host),
      to = boardCacheKey(target, host);
    const snapshot = storage.getItem(from);
    if (snapshot && storage.getItem(to) === null) writes.set(to, snapshot);
    const sourceWrites = readJournal(storage.getItem(from + ':writes'));
    const targetWrites = readJournal(storage.getItem(to + ':writes'));
    for (const [rid, cmd] of Object.entries(sourceWrites)) {
      if (Object.hasOwn(targetWrites, rid) && targetWrites[rid] !== cmd)
        throw new Error('a different pending board command already uses that request id');
      if (Object.entries(targetWrites).some(([otherId, other]) => otherId !== rid && other === cmd))
        throw new Error('this command already has a different pending request id on the radio');
      targetWrites[rid] = cmd;
    }
    if (Object.keys(sourceWrites).length) writes.set(to + ':writes', JSON.stringify(targetWrites));
  }
  writes.set(boardDirectoryKey(target), JSON.stringify([...hosts.values()]));
  const originalActive = storage.getItem(boardDirectoryKey(source) + ':active');
  if (originalActive && !storage.getItem(boardDirectoryKey(target) + ':active'))
    writes.set(boardDirectoryKey(target) + ':active', originalActive);
  writes.set(ownerKey(source), target);
  const previous = new Map<string, string | null>();
  try {
    for (const [key, value] of writes) {
      previous.set(key, storage.getItem(key));
      storage.setItem(key, value);
    }
  } catch (error) {
    for (const [key, value] of [...previous].reverse()) {
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
    }
    throw error;
  }
}
