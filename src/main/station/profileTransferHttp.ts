import { createReadStream, createWriteStream } from 'node:fs';
import { link } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { Schema } from 'effect';

import { ProfileApply } from '../../shared/stationMigration';
import { StationFailure } from './failure';
import { privateDirectory } from './localPermissions';
import {
  maxProfileBytes,
  type ProfileFileWorker,
  withTransferDirectory,
} from './profileTransferFiles';

export function profileTransfers(profile: string, worker: ProfileFileWorker) {
  let busy = false;
  return async function transfer(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
    signal: AbortSignal,
  ) {
    if (url.search)
      throw new StationFailure({
        code: 'invalid_input',
        message: 'file transfer takes no query parameters',
      });
    if (busy)
      throw new StationFailure({
        code: 'busy',
        message: 'another profile transfer is in progress',
      });
    busy = true;
    try {
      await withTransferDirectory(profile, async (scratch) => {
        const file = join(scratch, 'transfer.sqlite');
        if (req.method === 'POST') {
          const id = url.pathname.split('/').at(-1);
          const bytes = Number(req.headers['content-length']);
          if (
            !Schema.is(ProfileApply.fields.capture_id)(id) ||
            req.headers['content-type'] !== 'application/octet-stream' ||
            !Number.isSafeInteger(bytes) ||
            bytes < 1 ||
            bytes > maxProfileBytes
          )
            throw new StationFailure({
              code: 'invalid_input',
              message: 'invalid profile capture or size',
            });
          await pipeline(req, createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal });
          const stage = join(profile, 'imports');
          await privateDirectory(stage, true);
          try {
            await link(file, join(stage, id + '.sqlite'));
          } catch (cause) {
            if (cause instanceof Error && 'code' in cause && cause.code === 'EEXIST')
              throw new StationFailure({ code: 'conflict', message: 'capture already exists' });
            throw cause;
          }
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('{"ready":true}');
          return;
        }
        const report = Schema.decodeUnknownSync(
          Schema.Struct({ bytes: Schema.Int, sha256: Schema.String }),
        )(await worker('export', profile, file, signal));
        if (report.bytes > maxProfileBytes)
          throw new StationFailure({ code: 'invalid_input', message: 'profile exceeds 4 gib' });
        res.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': report.bytes,
          'x-meshcord-sha256': report.sha256,
          'cache-control': 'no-store',
        });
        await pipeline(createReadStream(file), res, { signal });
      });
    } finally {
      busy = false;
    }
  };
}
