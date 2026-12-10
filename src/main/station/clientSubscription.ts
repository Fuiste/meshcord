import type { StationChange, StationChangePage } from '../../shared/stationEvents';
import { stationChangePages, StationRemoteError } from './clientApi';

/** The caller acknowledges its projection by passing its cursor on the next pull. */
export function createClientSubscription(open = stationChangePages) {
  function start(directory: string, cursor: string) {
    const controller = new AbortController();
    return {
      directory,
      cursor,
      controller,
      pages: open(directory, cursor, controller.signal, undefined, true),
      pulling: false,
    };
  }
  let active: ReturnType<typeof start> | undefined;
  function cancel() {
    const current = active;
    active = undefined;
    current?.controller.abort();
    void current?.pages.return(undefined).catch(() => undefined);
  }
  async function next(directory: string, cursor: string): Promise<StationChangePage> {
    if (active?.directory !== directory || active.cursor !== cursor) {
      cancel();
      active = start(directory, cursor);
    }
    const session = active;
    if (session.pulling) throw new Error('station subscription already has a reader');
    session.pulling = true;
    try {
      const page = await session.pages.next();
      if (page.done) throw new Error('station event stream closed');
      const changes: StationChange[] = [];
      for (const change of page.value) {
        if (change.kind !== 'checkpoint' && change.cursor === session.cursor) continue;
        session.cursor = change.cursor;
        changes.push(change);
      }
      return changes;
    } catch (cause) {
      if (active === session) cancel();
      if (cause instanceof StationRemoteError && cause.code === 'resync_required') return 'resync';
      throw cause;
    } finally {
      session.pulling = false;
    }
  }
  return { next, cancel };
}
