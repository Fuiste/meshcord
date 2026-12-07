import { Schema } from 'effect';

import { StationSnapshot } from '../../shared/stationChatWire';

const valid = Schema.is(StationSnapshot);
let opening: Promise<IDBDatabase> | undefined;

function database() {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('meshcord-client-projections', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('profiles');
    request.onerror = () => {
      reject(new Error('client cache open failed', { cause: request.error }));
    };
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      resolve(db);
    };
  }).catch((error: unknown) => {
    opening = undefined;
    throw error;
  });
  return opening;
}

export async function cachedProjection(profile: string): Promise<StationSnapshot | undefined> {
  try {
    const db = await database();
    const value: unknown = await new Promise((resolve, reject) => {
      const req = db.transaction('profiles').objectStore('profiles').get(profile);
      req.onsuccess = () => {
        resolve(req.result as unknown);
      };
      req.onerror = () => {
        reject(new Error('client cache read failed', { cause: req.error }));
      };
    });
    return valid(value) && value.session_id && value.conversations.length <= 100
      ? value
      : undefined;
  } catch {
    // catch-no-log-ok restricted browser storage takes the normal snapshot path.
    return undefined;
  }
}

/** The cursor and the first page share one record, so a crash can only roll back both. */
export async function saveProjection(profile: string, snapshot: StationSnapshot) {
  if (!snapshot.session_id) return;
  try {
    const db = await database();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('profiles', 'readwrite');
      tx.oncomplete = () => {
        resolve();
      };
      tx.onabort = () => {
        reject(new Error('client cache write failed', { cause: tx.error }));
      };
      tx.objectStore('profiles').put(snapshot, profile);
    });
  } catch {
    // catch-no-log-ok the station remains authoritative if the optional cache is full or locked.
  }
}
