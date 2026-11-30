import { acceptsBody, type Envelope, packetCapacity } from '@/shared/meshcordMedia/wire';

export interface MediaAddress {
  identity: string;
  channelKey: string;
  sid: number;
}
export interface StoredMedia {
  key: string;
  envelope: Envelope;
  author: string;
  touched: number;
  outbound: boolean;
  serveUntil?: number;
  parts: (Uint8Array<ArrayBuffer> | null)[];
}
const MAX_RECORDS = 256; // 256 × 255 × 156 B < 10 MiB of media before database overhead.
export const DEFAULT_SERVE_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
export function canServe(clip: StoredMedia) {
  return clip.outbound && (clip.serveUntil ?? clip.touched + DEFAULT_SERVE_DAYS * DAY) > Date.now();
}
const mediaKey = (address: MediaAddress) =>
  JSON.stringify([address.identity, address.channelKey, address.sid]);
const events = new EventTarget();
export function onMediaChange(listener: () => void): () => void {
  events.addEventListener('changed', listener);
  return () => {
    events.removeEventListener('changed', listener);
  };
}

let opening: Promise<IDBDatabase> | undefined;
function database(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('meshcord-mediamesh', 2);
    open.onupgradeneeded = (event) => {
      const clips =
        event.oldVersion === 0
          ? open.result.createObjectStore('clips', { keyPath: 'key' })
          : open.transaction!.objectStore('clips');
      if (event.oldVersion === 0) clips.createIndex('touched', 'touched');
      clips.createIndex('sid', 'envelope.sid');
    };
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
    open.onerror = () => {
      reject(open.error ?? new Error('could not open media cache'));
    };
  }).catch((error: unknown) => {
    opening = undefined;
    throw error;
  });
  return opening;
}
export async function loadMedia(address: MediaAddress): Promise<StoredMedia | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const read = db.transaction('clips').objectStore('clips').get(mediaKey(address));
    read.onsuccess = () => {
      resolve(read.result as StoredMedia | undefined);
    };
    read.onerror = () => {
      reject(read.error ?? new Error('could not read media cache'));
    };
  });
}
/** Raw frames carry only a session id. A collision within this identity makes attribution impossible. */
export async function directAddress(
  identity: string,
  sid: number,
): Promise<MediaAddress | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const query = db.transaction('clips').objectStore('clips').index('sid').getAllKeys(sid);
    query.onerror = () => {
      reject(query.error ?? new Error('could not find media session'));
    };
    query.onsuccess = () => {
      const addresses: MediaAddress[] = [];
      for (const key of query.result) {
        if (typeof key !== 'string') continue;
        const [local, channelKey, cachedSid] = JSON.parse(key) as [string, string, number];
        if (local === identity && cachedSid === sid) addresses.push({ identity, channelKey, sid });
      }
      resolve(
        addresses.length === 1 && addresses[0].channelKey.startsWith('dm:')
          ? addresses[0]
          : undefined,
      );
    };
  });
}
async function mutate(
  address: MediaAddress,
  edit: (prior?: StoredMedia) => StoredMedia | undefined | null,
): Promise<void> {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('clips', 'readwrite'),
      store = tx.objectStore('clips'),
      key = mediaKey(address);
    let failure: unknown;
    let changed = false;
    tx.oncomplete = () => {
      if (changed) events.dispatchEvent(new Event('changed'));
      resolve();
    };
    tx.onabort = () => {
      reject(
        failure instanceof Error
          ? failure
          : (tx.error ?? new Error('media cache transaction aborted')),
      );
    };
    const lookup = store.get(key);
    lookup.onsuccess = () => {
      try {
        const prior = lookup.result as StoredMedia | undefined;
        const next = edit(prior);
        if (next === null && prior) {
          store.delete(key);
          changed = true;
          return;
        }
        if (!next) return;
        next.key = key;
        next.touched = Date.now();
        store.put(next);
        changed = true;
        if (prior) return;
        const count = store.count();
        count.onsuccess = () => {
          let excess = count.result - MAX_RECORDS;
          if (excess <= 0) return;
          const cursor = store.index('touched').openCursor();
          cursor.onsuccess = () => {
            const entry = cursor.result;
            if (excess <= 0) return;
            if (!entry) {
              failure = new Error('media cache is full of clips still being served');
              tx.abort();
              return;
            }
            if (entry.primaryKey !== key && !canServe(entry.value as StoredMedia)) {
              entry.delete();
              excess--;
            }
            entry.continue();
          };
        };
      } catch (e) {
        // catch-no-log-ok the transaction's onabort callback rejects with this original failure.
        failure = e;
        tx.abort();
      }
    };
  });
}
/** A preflighted announcement can still be rejected locally before it enters chat. */
export function discardUnsubmittedMedia(address: MediaAddress) {
  return mutate(address, (prior) => (prior?.outbound ? null : undefined));
}
export function registerMedia(
  address: MediaAddress,
  env: Envelope,
  author: string,
  bytes?: Uint8Array,
  serveDays = DEFAULT_SERVE_DAYS,
): Promise<void> {
  return mutate(address, (prior) => {
    if (prior) {
      if (
        bytes ||
        prior.author !== author ||
        prior.envelope.mode !== env.mode ||
        prior.envelope.packets !== env.packets ||
        prior.envelope.measure !== env.measure
      )
        throw new Error('ambiguous media session');
      return;
    }
    const stride = packetCapacity(env.mode);
    if (bytes && Math.ceil(bytes.length / stride) !== env.packets)
      throw new Error('invalid media size');
    const parts = Array.from({ length: env.packets }, (_, i) =>
      bytes ? new Uint8Array(bytes.slice(i * stride, (i + 1) * stride)) : null,
    );
    return {
      key: '',
      envelope: env,
      author,
      outbound: !!bytes,
      ...(bytes ? { serveUntil: Date.now() + serveDays * DAY } : {}),
      touched: 0,
      parts,
    };
  });
}
export function storePart(
  address: MediaAddress,
  index: number,
  body: Uint8Array<ArrayBuffer>,
): Promise<void> {
  return mutate(address, (prior) => {
    if (!prior || prior.outbound || !acceptsBody(prior.envelope, index, body)) return;
    const existing = prior.parts[index];
    if (existing) {
      if (existing.some((v, i) => v !== body[i]) || existing.length !== body.length)
        throw new Error('conflicting media packet');
      return;
    }
    prior.parts[index] = body;
    return prior;
  });
}
export function assemble(clip: StoredMedia): Uint8Array<ArrayBuffer> | undefined {
  const chunks = clip.parts.filter((p): p is Uint8Array<ArrayBuffer> => p !== null);
  if (chunks.length !== clip.envelope.packets) return;
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let start = 0;
  for (const piece of chunks) {
    all.set(piece, start);
    start += piece.length;
  }
  return all;
}
