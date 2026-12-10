import { lookup } from 'node:dns/promises';

import { fetch as request } from 'undici';

import { stripConnectHostBrackets } from '../../shared/connectHost';
import { isValidIpLiteral } from '../../shared/ipLiteral';
import {
  createPinnedPublicAgent,
  isGlobalPublicAddress,
} from '../../shared/node/pinnedPublicConnect';
import { StationFailure } from './failure';

const maxBytes = 1024 * 1024;

export class AnalyzerHttpError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs = 0,
    readonly status?: number,
  ) {
    super(message);
  }
}

/** Keep the deployment prefix and accept a pasted SPA link, e.g. /station/#/channels. */
export function normalizeAnalyzerUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new StationFailure({
      code: 'invalid_input',
      message: 'Enter a valid HTTPS analyzer URL',
    });
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.href.length > 1024
  )
    throw new StationFailure({
      code: 'invalid_input',
      message: 'Use an HTTPS analyzer URL without credentials or a query',
    });
  const host = stripConnectHostBrackets(url.hostname);
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    (isValidIpLiteral(host) && !isGlobalPublicAddress(host)) ||
    (!host.includes('.') && !host.includes(':'))
  )
    throw new StationFailure({
      code: 'invalid_input',
      message: 'Use a publicly reachable analyzer',
    });
  url.hash = '';
  return url.href.replace(/\/+$/, '');
}

export type AnalyzerRead = (url: URL, signal?: AbortSignal) => Promise<unknown>;

export async function analyzerAgent(url: URL) {
  const { address } = await lookup(stripConnectHostBrackets(url.hostname), { family: 0 });
  if (!isGlobalPublicAddress(address))
    throw new Error('Analyzer address is not publicly reachable');
  return createPinnedPublicAgent(url, address);
}

export const readAnalyzerJson: AnalyzerRead = async (url, signal) => {
  const deadline = AbortSignal.timeout(12_000);
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline;
  stop.throwIfAborted();
  const agent = await analyzerAgent(url);
  try {
    const response = await request(url, {
      dispatcher: agent,
      signal: stop,
      redirect: 'error',
      headers: { accept: 'application/json' },
    });
    if (!response.ok || !response.body) {
      const after = response.headers.get('retry-after');
      const seconds =
        after && /^\d+$/.test(after) ? Number(after) * 1000 : Date.parse(after ?? '') - Date.now();
      throw new AnalyzerHttpError(
        'Analyzer returned HTTP ' + String(response.status),
        response.status === 429 || response.status === 503
          ? Math.min(3_600_000, Math.max(0, seconds || 0))
          : 0,
        response.status,
      );
    }
    if (!response.headers.get('content-type')?.toLowerCase().includes('json'))
      throw new Error('The analyzer did not return JSON');
    const chunks: Uint8Array[] = [];
    let size = 0;
    const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>;
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      size += chunk.byteLength;
      if (size > maxBytes) throw new Error('Analyzer response is too large');
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally {
    await agent.destroy();
  }
};
