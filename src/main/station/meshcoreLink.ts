import { isIP, Socket } from 'node:net';

import { Data } from 'effect';

import { commandFrame, CompanionFrameReader, response } from './meshcoreFrames';

export interface MeshcoreTcpTarget {
  readonly host: string;
  readonly port: number;
}

export class MeshcoreTcpError extends Data.TaggedError('MeshcoreTcpError')<{
  readonly code: 'invalid' | 'disconnected' | 'rejected' | 'unknown';
  readonly message: string;
  readonly radioError?: number;
}> {}

export function validateMeshcoreTcpTarget({ host, port }: MeshcoreTcpTarget): void {
  const hostname =
    typeof host === 'string' &&
    host.length > 0 &&
    host.length <= 253 &&
    host
      .split('.')
      .every(
        (label) =>
          /^[a-z0-9-]{1,63}$/i.test(label) && !label.startsWith('-') && !label.endsWith('-'),
      );
  if (
    (!hostname && !(typeof host === 'string' && isIP(host))) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw new MeshcoreTcpError({ code: 'invalid', message: 'Invalid MeshCore TCP host or port' });
}

export function asMeshcoreError(cause: unknown): MeshcoreTcpError {
  return cause instanceof MeshcoreTcpError
    ? cause
    : new MeshcoreTcpError({
        code: 'disconnected',
        message: cause instanceof Error ? cause.message : 'MeshCore connection failed',
      });
}

const timeoutMs = 5000;
type FrameObserver = (frame: Buffer, observedAt: number) => void;

interface Waiter {
  readonly accepts: (code: number) => boolean;
  readonly resolve: (frame: Buffer) => void;
  readonly reject: (error: MeshcoreTcpError) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly transmitting: boolean;
}

/** One physical transport and one outstanding command. A timed-out response cannot be
 * correlated safely, so retire the connection before another request can take its place. */
export class MeshcoreLink {
  private readonly socket = new Socket();
  private pending?: Waiter;
  private closed?: MeshcoreTcpError;
  private tail: Promise<void> = Promise.resolve();
  private queued = 0;

  constructor(
    observer: FrameObserver,
    private readonly ended: (error: MeshcoreTcpError) => void,
  ) {
    const frames = new CompanionFrameReader((frame) => {
      const code = frame[0];
      const waiter = this.pending;
      if (
        waiter &&
        (waiter.accepts(code) || code === response.error || code === response.disabled)
      ) {
        this.pending = undefined;
        clearTimeout(waiter.timer);
        if (code === response.error || code === response.disabled) {
          waiter.reject(
            new MeshcoreTcpError({
              code: 'rejected',
              radioError: frame[1],
              message: 'MeshCore companion rejected command',
            }),
          );
        } else waiter.resolve(frame);
      }
      observer(frame, Date.now());
    });
    this.socket.on('data', (data: Buffer) => {
      try {
        frames.push(data);
      } catch (cause) {
        // catch-no-log-ok The socket owner and its pending command both receive this error.
        this.close(asMeshcoreError(cause));
      }
    });
    this.socket.on('error', (cause) => {
      this.close(asMeshcoreError(cause));
    });
    this.socket.on('close', () => {
      this.close();
    });
  }

  async connect(target: MeshcoreTcpTarget, signal?: AbortSignal): Promise<void> {
    validateMeshcoreTcpTarget(target);
    this.socket.setNoDelay(true);
    await new Promise<void>((resolve, reject) => {
      const cancelled = () => {
        this.close(
          new MeshcoreTcpError({ code: 'disconnected', message: 'MeshCore connection cancelled' }),
        );
      };
      const timer = setTimeout(() => {
        this.close(
          new MeshcoreTcpError({
            code: 'disconnected',
            message: 'MeshCore connection timed out',
          }),
        );
      }, timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancelled);
        this.socket.off('close', failed);
        this.socket.off('connect', connected);
      };
      const failed = () => {
        cleanup();
        reject(
          this.closed ??
            new MeshcoreTcpError({
              code: 'disconnected',
              message: 'MeshCore TCP connection closed',
            }),
        );
      };
      const connected = () => {
        cleanup();
        resolve();
      };
      this.socket.once('close', failed);
      this.socket.once('connect', connected);
      signal?.addEventListener('abort', cancelled, { once: true });
      if (signal?.aborted) cancelled();
      else this.socket.connect(target.port, target.host);
    });
  }

  /** Reserve the command lane across an atomic sequence, e.g. verify channel then send. */
  serialize<A>(work: () => Promise<A>): Promise<A> {
    if (this.queued >= 64)
      return Promise.reject(
        new MeshcoreTcpError({ code: 'rejected', message: 'MeshCore command queue is full' }),
      );
    this.queued++;
    const run = this.tail
      .then(() => {
        if (this.closed) throw this.closed;
        return work();
      })
      .finally(() => {
        this.queued--;
      });
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  request(
    payload: Buffer,
    accepts: (code: number) => boolean,
    transmitting = false,
  ): Promise<Buffer> {
    if (this.closed) return Promise.reject(this.closed);
    if (this.pending)
      return Promise.reject(
        new MeshcoreTcpError({ code: 'invalid', message: 'MeshCore command lane is occupied' }),
      );
    const bytes = commandFrame(payload);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.close(
          new MeshcoreTcpError({
            code: 'disconnected',
            message: 'Timed out waiting for the MeshCore companion',
          }),
        );
      }, timeoutMs);
      this.pending = { resolve, reject, accepts, transmitting, timer };
      this.socket.write(bytes, (cause) => {
        if (cause) this.close(asMeshcoreError(cause));
      });
    });
  }

  close(
    error = new MeshcoreTcpError({
      code: 'disconnected',
      message: 'MeshCore companion disconnected',
    }),
  ): void {
    if (this.closed) return;
    this.closed = error;
    this.socket.destroy();
    const waiter = this.pending;
    if (waiter) {
      this.pending = undefined;
      clearTimeout(waiter.timer);
      waiter.reject(
        waiter.transmitting
          ? new MeshcoreTcpError({
              code: 'unknown',
              message: 'Connection ended after MeshCore send handoff; result unknown',
            })
          : error,
      );
    }
    this.ended(error);
  }
}
