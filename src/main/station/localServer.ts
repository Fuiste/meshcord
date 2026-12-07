import { generateKeyPair, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmod, lstat, mkdir, rename, rm } from 'node:fs/promises';
import type { RequestListener } from 'node:http';
import { createServer } from 'node:https';
import type { Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';

import * as forge from 'node-forge';

import {
  endpointFilename,
  type LocalDescriptor,
  localSocketPath,
  pipeName,
  runtimeDirectory,
  stationHostname,
} from './localEndpoint';
import { openPrivateFile, privateDirectory, restrictWindowsPipe } from './localPermissions';

const generateRsaKey = promisify(generateKeyPair);
export class StationAlreadyRunningError extends Error {
  constructor() {
    super('A station already owns this profile');
    this.name = 'StationAlreadyRunningError';
  }
}

interface StationApplication {
  readonly handler: RequestListener;
  readonly close: () => Promise<void>;
}

function acquireProfileLock(directory: string): DatabaseSync {
  // SQLite holds a real kernel writer lock, which is released even on SIGKILL.
  // The station database and the lock use separate connections and files.
  const lock = new DatabaseSync(join(directory, 'ownership.sqlite'));
  try {
    lock.exec('BEGIN IMMEDIATE');
    return lock;
  } catch (cause) {
    lock.close();
    if (cause instanceof Error && 'errcode' in cause && cause.errcode === 5) {
      throw new StationAlreadyRunningError();
    }
    throw cause;
  }
}

function generateKeys() {
  return generateRsaKey('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
}

async function createServerIdentity() {
  // Electron's TLS verifier requires an actual CA, even for a private IPC endpoint.
  const [issuerKeys, { privateKey, publicKey }] = await Promise.all([
    generateKeys(),
    generateKeys(),
  ]);
  const issuer = forge.pki.createCertificate();
  issuer.publicKey = forge.pki.publicKeyFromPem(issuerKeys.publicKey);
  issuer.serialNumber = '01' + randomBytes(15).toString('hex');
  issuer.validity.notBefore = new Date(Date.now() - 60_000);
  issuer.validity.notAfter.setUTCFullYear(issuer.validity.notAfter.getUTCFullYear() + 10);
  const authorityName = [{ name: 'commonName', value: 'meshcord ' + issuer.serialNumber }];
  issuer.setSubject(authorityName);
  issuer.setIssuer(authorityName);
  issuer.setExtensions([
    { name: 'basicConstraints', critical: true, cA: true, pathLenConstraint: 0 },
    { name: 'keyUsage', critical: true, keyCertSign: true },
  ]);
  const issuerKey = forge.pki.privateKeyFromPem(issuerKeys.privateKey);
  issuer.sign(issuerKey, forge.md.sha256.create());
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = '01' + randomBytes(15).toString('hex');
  cert.validity.notBefore = new Date(Date.now() - 60_000);
  cert.validity.notAfter.setUTCFullYear(cert.validity.notAfter.getUTCFullYear() + 10);
  const subject = [{ name: 'commonName', value: stationHostname }];
  cert.setSubject(subject);
  cert.setIssuer(authorityName);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 2, value: stationHostname }] },
  ]);
  cert.sign(issuerKey, forge.md.sha256.create());
  return {
    key: privateKey,
    cert: forge.pki.certificateToPem(cert),
    authority: forge.pki.certificateToPem(issuer),
  };
}

async function prepareUnixSocket(path: string) {
  await privateDirectory(dirname(path), true);
  const prior = await lstat(path).catch((cause: unknown) => {
    if (cause instanceof Error && 'code' in cause && cause.code === 'ENOENT') return undefined;
    throw cause;
  });
  if (!prior) return;
  if (!prior.isSocket() || prior.uid !== process.getuid?.())
    throw new Error('Unsafe station socket path');
  await rm(path);
}

/** Acquire ownership before constructing any database, radio or subscriber state. */
export async function acquireLocalStation(
  profileDirectory: string,
  openApplication: () => Promise<StationApplication>,
): Promise<{ close(): Promise<void> }> {
  const directory = runtimeDirectory(profileDirectory);
  await mkdir(dirname(profileDirectory), { recursive: true, mode: 0o700 });
  await privateDirectory(profileDirectory, true);
  await privateDirectory(directory, true);
  const lock = acquireProfileLock(directory);
  const discovery = join(directory, endpointFilename);
  const generation = randomBytes(16).toString('hex');
  const pending = join(directory, generation + '.tmp');
  const socketPath = localSocketPath(directory, generation);
  const sockets = new Set<Socket>();
  let server: ReturnType<typeof createServer> | undefined;
  let app: StationApplication | undefined;
  let published = false;
  let closing: Promise<void> | undefined;

  async function shutdown() {
    try {
      try {
        if (server?.listening) {
          const stopped = new Promise<void>((done) =>
            server!.close(() => {
              done();
            }),
          );
          for (const socket of sockets) socket.destroy();
          await stopped;
        }
      } finally {
        await app?.close();
      }
    } finally {
      try {
        if (published) await rm(discovery, { force: true });
        await rm(pending, { force: true });
      } finally {
        lock.close();
      }
    }
  }

  try {
    // Invalidate a descriptor left by a killed station before acquiring any devices.
    await rm(discovery, { force: true });
    if (process.platform !== 'win32') await prepareUnixSocket(socketPath);
    const identity = await createServerIdentity();
    const secret = randomBytes(32).toString('hex');
    const expected = Buffer.from('Bearer ' + secret);
    server = createServer(
      {
        key: identity.key,
        cert: identity.cert,
        minVersion: 'TLSv1.3',
        handshakeTimeout: 5000,
        maxHeaderSize: 8 * 1024,
        headersTimeout: 10000,
        // Large, authenticated captures can take several minutes to upload.
        requestTimeout: 10 * 60_000,
      },
      (request, response) => {
        const presented = Buffer.from(request.headers.authorization ?? '');
        if (
          !published ||
          presented.length !== expected.length ||
          !timingSafeEqual(presented, expected)
        ) {
          response.writeHead(401, { 'content-type': 'application/json', connection: 'close' });
          response.end(
            JSON.stringify({
              code: 'unauthorized',
              message: 'Local station authorization required',
            }),
          );
          return;
        }
        if (request.method === 'POST' && !request.url?.startsWith('/v1/profile/captures/')) {
          const deadline = setTimeout(() => request.destroy(), 30_000);
          deadline.unref();
          const received = () => {
            clearTimeout(deadline);
          };
          request.once('end', received);
          request.once('close', received);
        }
        app!.handler(request, response);
      },
    );
    server.maxConnections = 128;
    server.on('connection', (socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    await new Promise<void>((resolve, reject) => {
      server!.once('error', reject);
      server!.listen(socketPath, () => {
        server!.off('error', reject);
        resolve();
      });
    });
    if (process.platform === 'win32') await restrictWindowsPipe(pipeName(generation));
    else await chmod(socketPath, 0o600);
    app = await openApplication();
    const descriptor: LocalDescriptor = {
      version: 1,
      generation,
      secret,
      certificate: identity.authority,
    };
    const file = await openPrivateFile(pending);
    try {
      await file.writeFile(JSON.stringify(descriptor));
    } finally {
      await file.close();
    }
    await rename(pending, discovery);
    published = true;
    return { close: () => (closing ??= shutdown()) };
  } catch (cause) {
    await shutdown();
    throw cause;
  }
}

export function startLocalStation(profileDirectory: string, handler: RequestListener) {
  return acquireLocalStation(profileDirectory, () =>
    Promise.resolve({ handler, close: () => Promise.resolve() }),
  );
}
