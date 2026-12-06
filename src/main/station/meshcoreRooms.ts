import { MeshcoreCompanionError, type MeshcoreLink } from './meshcoreByteLink';
import { readMeshcoreContacts } from './meshcoreContacts';

type RoomRole = 'readonly' | 'readwrite' | 'admin';
interface Expectation {
  complete: (result: RoomRole | Error) => void;
  timer: ReturnType<typeof setTimeout>;
  armed: boolean;
}
const failure = (message: string, code: 'rejected' | 'disconnected' | 'invalid' = 'rejected') =>
  new MeshcoreCompanionError({ code, message });

/** Untagged SENT belongs to the single companion command lane. Login results arrive later by prefix. */
export function roomLink(link: MeshcoreLink, exclusive: <T>(work: () => Promise<T>) => Promise<T>) {
  const waiters = new Map<string, Expectation>();
  const roles = new Map<string, RoomRole>();
  const hostTypes = new Map<string, number>();
  const retired = new Set<string>();
  function finish(prefix: string, result: RoomRole | Error) {
    const pending = waiters.get(prefix);
    if (!pending) return;
    waiters.delete(prefix);
    clearTimeout(pending.timer);
    pending.complete(result);
  }
  function accept(frame: Buffer) {
    if (frame[0] !== 0x85 && frame[0] !== 0x86) return false;
    if (frame.length < 8) return true;
    const key = frame.subarray(2, 8).toString('hex');
    if (!waiters.get(key)?.armed) return true;
    if (frame[0] === 0x86) {
      finish(key, failure('room login rejected'));
      return true;
    }
    const acl = frame.length >= 13 ? frame[12] & 3 : undefined;
    const role =
      acl === undefined
        ? frame[1] === 1
          ? 'admin'
          : frame[1] === 0
            ? 'readwrite'
            : 'readonly'
        : acl === 3
          ? 'admin'
          : acl === 2
            ? 'readwrite'
            : 'readonly';
    finish(key, role);
    return true;
  }
  async function login(key: string, password: Uint8Array, type: 2 | 3) {
    if (!/^[a-f0-9]{64}$/.test(key) || password.length > 15 || password.includes(0))
      throw failure('invalid room key or password length', 'invalid');
    const prefix = key.slice(0, 12);
    if (retired.has(prefix))
      throw failure('reconnect the radio before retrying this timed-out room login');
    // Companion firmware holds one pending_login and correlates its RF reply by four bytes.
    if (waiters.size) throw failure('the radio already has a pending room login');
    const expire = () => {
      retired.add(prefix);
      finish(
        prefix,
        new MeshcoreCompanionError({ code: 'unknown', message: 'room login outcome unknown' }),
      );
    };
    const timer = setTimeout(expire, 60_000);
    const promise = new Promise<RoomRole | Error>((complete) => {
      waiters.set(prefix, { complete, timer, armed: false });
    });
    try {
      await link.serialize(async () => {
        const peers = (await readMeshcoreContacts(link)).filter(
          (p) => p.publicKey.slice(0, 8) === key.slice(0, 8),
        );
        if (peers.length !== 1 || peers[0].publicKey !== key || peers[0].type !== type)
          throw failure('select an unambiguous contact of the requested host type');
        const awaiting = waiters.get(prefix);
        if (!awaiting) throw failure('room login expired before handoff');
        roles.delete(key);
        awaiting.armed = true;
        const command = Buffer.concat([Buffer.from([26]), Buffer.from(key, 'hex'), password]);
        try {
          const sent = await link.request(command, (code) => code === 6, true);
          if (sent.length < 10 || sent.subarray(2, 6).toString('hex') !== key.slice(0, 8)) {
            retired.add(prefix);
            throw new MeshcoreCompanionError({
              code: 'unknown',
              message: 'radio returned an uncorrelated room login receipt',
            });
          }
        } finally {
          command.fill(0);
        }
      });
      const result = await promise;
      if (result instanceof Error) throw result;
      roles.set(key, result);
      hostTypes.set(key, type);
      return result;
    } finally {
      clearTimeout(timer);
      waiters.delete(prefix);
    }
  }
  return {
    login: (key: string, password: Uint8Array, type: 2 | 3 = 3) =>
      exclusive(() => login(key, password, type)),
    accept,
    role: (key: string, type: 2 | 3 = 3) =>
      hostTypes.get(key) === type ? roles.get(key) : undefined,
    invalidate: (key: string) => {
      roles.delete(key);
      hostTypes.delete(key);
    },
    list: () =>
      Array.from(roles, ([peer_key, role]) => ({ peer_key, role })).filter(
        (r) => hostTypes.get(r.peer_key) === 3,
      ),
    leave: async (key: string) => {
      if (!/^[a-f0-9]{64}$/.test(key)) throw failure('invalid room key', 'invalid');
      const prefix = key.slice(0, 12);
      if (waiters.has(prefix)) {
        retired.add(prefix);
        finish(prefix, failure('room login cancelled'));
      }
      await link.serialize(() =>
        link.request(
          Buffer.concat([Buffer.from([29]), Buffer.from(key, 'hex')]),
          (code) => code === 0,
        ),
      );
      roles.delete(key);
      hostTypes.delete(key);
    },
    close: () => {
      for (const key of waiters.keys()) finish(key, failure('radio disconnected', 'disconnected'));
      roles.clear();
      hostTypes.clear();
    },
  };
}
