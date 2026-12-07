import { Data } from 'effect';

import {
  commandFrame,
  CompanionFrameReader,
  maxCompanionFrameLength,
  response,
} from './meshcoreFrames';
import { type MeshcoreByteTransport, skipSerialPreamble } from './meshcoreTransport';

export class MeshcoreCompanionError extends Data.TaggedError('MeshcoreCompanionError')<{
  readonly code: 'invalid' | 'disconnected' | 'rejected' | 'unknown';
  readonly message: string;
  readonly radioError?: number;
  readonly disabled?: boolean;
}> {}

export function asMeshcoreError(cause: unknown): MeshcoreCompanionError {
  return cause instanceof MeshcoreCompanionError
    ? cause
    : new MeshcoreCompanionError({
        code: 'disconnected',
        message: cause instanceof Error ? cause.message : 'MeshCore connection failed',
      });
}

const timeoutMs = 5000;
type FrameObserver = (frame: Buffer, observedAt: number) => void;

interface Waiter {
  readonly progress?: (frame: Buffer) => boolean;
  readonly accepts: (code: number) => boolean;
  readonly resolve: (frame: Buffer) => void;
  readonly reject: (error: MeshcoreCompanionError) => void;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly transmitting: boolean;
}

/** One physical transport and one outstanding command. A timed-out response cannot be
 * correlated safely, so retire the connection before another request can take its place. */
export class MeshcoreLink {
  private failOpen?: (error: MeshcoreCompanionError) => void;
  released: Promise<void> = Promise.resolve();
  private pending?: Waiter;
  private closed?: MeshcoreCompanionError;
  private tail: Promise<void> = Promise.resolve();
  private queued = 0;

  constructor(
    private readonly transport: MeshcoreByteTransport,
    observer: FrameObserver,
    private readonly ended: (error: MeshcoreCompanionError) => void,
  ) {
    const deliver = (frame: Buffer) => {
      if (!frame.length || frame.length > maxCompanionFrameLength)
        throw new Error('Invalid MeshCore notification length');
      const code = frame[0];
      const waiter = this.pending;
      if (waiter?.progress?.(frame)) waiter.timer.refresh();
      if (
        waiter &&
        (waiter.accepts(code) || code === response.error || code === response.disabled)
      ) {
        this.pending = undefined;
        clearTimeout(waiter.timer);
        if (code === response.error || code === response.disabled) {
          waiter.reject(
            new MeshcoreCompanionError({
              code: 'rejected',
              radioError: frame[1],
              disabled: code === response.disabled,
              message: 'MeshCore companion rejected command',
            }),
          );
        } else waiter.resolve(frame);
      }
      observer(frame, Date.now());
    };
    const frames = new CompanionFrameReader(deliver);
    const consume = (data: Buffer) => {
      frames.push(data);
    };
    const read = transport.packet
      ? deliver
      : transport.serial
        ? skipSerialPreamble(consume)
        : consume;
    transport.stream.on('data', (data: Buffer) => {
      try {
        read(data);
      } catch (cause) {
        // catch-no-log-ok The socket owner and its pending command both receive this error.
        this.close(asMeshcoreError(cause));
      }
    });
    transport.stream.on('error', (cause) => {
      this.close(asMeshcoreError(cause));
    });
    transport.stream.on('close', () => {
      this.close();
    });
  }

  async connect(signal?: AbortSignal): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      const cancelled = () => {
        this.close(
          new MeshcoreCompanionError({
            code: 'disconnected',
            message: 'MeshCore connection cancelled',
          }),
        );
      };
      const timer = setTimeout(() => {
        this.close(
          new MeshcoreCompanionError({
            code: 'disconnected',
            message: 'MeshCore connection timed out',
          }),
        );
      }, this.transport.openTimeoutMs ?? timeoutMs);
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancelled);
        this.failOpen = undefined;
      };
      this.failOpen = (error) => {
        cleanup();
        reject(error);
      };
      signal?.addEventListener('abort', cancelled, { once: true });
      if (signal?.aborted) {
        cancelled();
        return;
      }
      this.transport.open((error) => {
        if (error) this.close(asMeshcoreError(error));
        else if (!this.closed) {
          cleanup();
          resolve();
        }
      });
    });
  }

  /** Reserve the command lane across an atomic sequence, e.g. verify channel then send. */
  serialize<A>(work: () => Promise<A>): Promise<A> {
    if (this.queued >= 64)
      return Promise.reject(
        new MeshcoreCompanionError({ code: 'rejected', message: 'MeshCore command queue is full' }),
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

  tryIdle<A>(work: () => Promise<A>): Promise<A | undefined> {
    return this.queued || this.pending ? Promise.resolve(undefined) : this.serialize(work);
  }

  request(
    payload: Buffer,
    accepts: (code: number) => boolean,
    transmitting = false,
    progress?: (frame: Buffer) => boolean,
  ): Promise<Buffer> {
    if (this.closed) return Promise.reject(this.closed);
    if (this.pending)
      return Promise.reject(
        new MeshcoreCompanionError({
          code: 'invalid',
          message: 'MeshCore command lane is occupied',
        }),
      );
    if (!payload.length || payload.length > maxCompanionFrameLength)
      return Promise.reject(
        new MeshcoreCompanionError({ code: 'invalid', message: 'Invalid MeshCore command length' }),
      );
    const bytes = this.transport.packet ? payload : commandFrame(payload);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.close(
          new MeshcoreCompanionError({
            code: 'disconnected',
            message: 'Timed out waiting for the MeshCore companion',
          }),
        );
      }, timeoutMs);
      this.pending = { resolve, reject, accepts, transmitting, timer, progress };
      this.transport.stream.write(bytes, (cause) => {
        if (cause) this.close(asMeshcoreError(cause));
      });
    });
  }

  close(
    error = new MeshcoreCompanionError({
      code: 'disconnected',
      message: 'MeshCore companion disconnected',
    }),
  ): void {
    if (this.closed) return;
    this.closed = error;
    this.failOpen?.(error);
    this.released = this.transport.close();
    // A later scope finalizer can observe failure even if the peer disconnected first.
    void this.released.catch(() => undefined);
    const waiter = this.pending;
    if (waiter) {
      this.pending = undefined;
      clearTimeout(waiter.timer);
      waiter.reject(
        waiter.transmitting
          ? new MeshcoreCompanionError({
              code: 'unknown',
              message: 'Connection ended after MeshCore send handoff; result unknown',
            })
          : error,
      );
    }
    this.ended(error);
  }
}
