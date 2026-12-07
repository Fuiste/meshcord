import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { link, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { Schema } from 'effect';

import { ProfilePreview } from '../../shared/stationMigration';
import { checkStationResponse } from './clientApi';
import { requestLocalStation } from './localClient';
import {
  maxProfileBytes,
  profileDeadlineMs,
  type ProfileFileWorker,
  withTransferDirectory,
} from './profileTransferFiles';

export async function previewProfile(
  directory: string,
  source: string,
  worker: ProfileFileWorker,
  signal?: AbortSignal,
) {
  return withTransferDirectory(tmpdir(), async (scratch) => {
    const preview = Schema.decodeUnknownSync(ProfilePreview)(
      await worker('preview', source, scratch, signal),
    );
    if (!/^[a-f0-9-]{36}$/.test(preview.capture_id)) throw new Error('invalid capture identifier');
    const path = join(scratch, 'imports', preview.capture_id + '.sqlite');
    const { size } = await stat(path);
    if (size > maxProfileBytes) throw new Error('profile capture exceeds 4 gib');
    const stream = createReadStream(path);
    try {
      const response = await requestLocalStation(
        directory,
        '/v1/profile/captures/' + preview.capture_id,
        {
          method: 'POST',
          upload: { stream, bytes: size },
          signal,
          deadlineMs: profileDeadlineMs,
        },
      );
      try {
        await checkStationResponse(response);
      } finally {
        response.destroy();
      }
      return preview;
    } finally {
      stream.destroy();
    }
  });
}

export async function downloadProfile(directory: string, filename: string, signal?: AbortSignal) {
  const dest = resolve(filename);
  return withTransferDirectory(dirname(dest), async (scratch) => {
    const file = join(scratch, 'snapshot.sqlite');
    const response = await requestLocalStation(directory, '/v1/profile/export', {
      signal,
      deadlineMs: profileDeadlineMs,
    });
    try {
      await checkStationResponse(response);
      const size = Number(response.headers['content-length']);
      const digest = response.headers['x-meshcord-sha256'];
      if (
        !Number.isSafeInteger(size) ||
        size <= 0 ||
        size > maxProfileBytes ||
        typeof digest !== 'string' ||
        !/^[0-9a-f]{64}$/.test(digest)
      )
        throw new Error('invalid profile export metadata');
      let bytes = 0;
      const hash = createHash('sha256');
      await pipeline(
        response,
        async function* (chunks) {
          for await (const value of chunks) {
            const chunk: unknown = value;
            if (!(chunk instanceof Uint8Array)) throw new Error('invalid profile export bytes');
            bytes += chunk.byteLength;
            if (bytes > size) throw new Error('profile export exceeded declared size');
            hash.update(chunk);
            yield chunk;
          }
        },
        createWriteStream(file, { flags: 'wx', mode: 0o600 }),
        { signal },
      );
      if (bytes !== size || hash.digest('hex') !== digest)
        throw new Error('incomplete profile export');
      await link(file, dest);
      return { bytes, sha256: digest };
    } finally {
      response.destroy();
    }
  });
}
