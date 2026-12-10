import { Schema } from 'effect';

import { ArchiveChunk, ArchiveIndex, ArchivePage } from '../../shared/stationArchiveWire';
import { StationRemoteError } from './clientApi';

type Query = (path: string) => Promise<unknown>;
export async function archiveIndex(query: Query, params: URLSearchParams): Promise<ArchiveIndex> {
  try {
    return Schema.decodeUnknownSync(ArchiveIndex)(
      await query('/v1/profile/archive-index?' + params.toString()),
    );
  } catch (cause) {
    // catch-no-log-ok Older stations expose only the original archive endpoint.
    if (!(cause instanceof StationRemoteError) || cause.code !== 'not_found') throw cause;
    const page = Schema.decodeUnknownSync(ArchivePage)(
      await query('/v1/profile/archive?' + params.toString()),
    );
    return {
      next: page.next,
      rows: page.rows.map(({ record, ...row }) => {
        const preview = JSON.stringify(record);
        return { ...row, preview, bytes: Buffer.byteLength(preview) };
      }),
    };
  }
}

/** Each pull requests at most 64 KiB. Consumers can stop without an open cursor on the station. */
export async function* archiveBytes(
  query: Query,
  collection: 'records' | 'conflicts',
  seq: number,
) {
  if (!Number.isSafeInteger(seq) || seq < 1) throw new Error('invalid archive record');
  const path = '/v1/profile/archive/' + collection + '/' + String(seq) + '?offset=';
  let offset = 0;
  let total: number | undefined;
  do {
    const chunk = Schema.decodeUnknownSync(ArchiveChunk)(await query(path + String(offset)));
    const data = Buffer.from(chunk.data, 'base64');
    if (
      chunk.offset !== offset ||
      chunk.bytes < offset ||
      (total !== undefined && total !== chunk.bytes) ||
      data.byteLength !== Math.min(65536, chunk.bytes - offset)
    )
      throw new Error('invalid archive chunk');
    total = chunk.bytes;
    offset += data.byteLength;
    yield data;
  } while (offset < total);
}
