import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { StationDesktopApi } from '../../shared/stationDesktop';
import type { NodeSeries, NodeWatchlist as WatchlistPage } from '../../shared/stationNodes';
import { NodeWatchlist } from './NodeWatchlist';

it('loads favorites in bulk and opens a retained reading for a missing contact without a radio action', async () => {
  const radio = '1'.repeat(64),
    peer = '2'.repeat(64);
  const series: NodeSeries = {
    series_id: 'status:curr_tx_queue_len',
    source: 'status',
    metric: 'curr_tx_queue_len',
    channel: null,
    field: 'value',
    unit: 'packets',
    value: 0,
    observed_at: 10000,
    pinned: true,
  };
  const row = {
    peer_key: peer,
    name: 'old ridge',
    type: 2,
    active: false,
    last_advert_seconds: 0,
    conversation_id: null,
    unread_count: 0,
    pins: [series],
  };
  const watchlist: WatchlistPage = {
    radio_id: radio,
    next: null,
    nodes: [row, { ...row, peer_key: '3'.repeat(64), name: 'old fern', pins: [] }],
  };
  const api = {
    nodeWatchlist: vi.fn().mockResolvedValue(watchlist),
    contacts: vi.fn().mockResolvedValue({ contacts: [] }),
    nodeObservations: vi.fn().mockResolvedValue({
      radio_id: radio,
      peer_key: peer,
      status_at: 10000,
      telemetry_at: null,
      telemetry_truncated: false,
      series: [series],
    }),
    nodeHistory: vi.fn().mockResolvedValue({
      radio_id: radio,
      peer_key: peer,
      series,
      samples: [{ observed_at: 10000, value: 0 }],
      truncated: false,
    }),
    repeaterAction: vi.fn(),
    repeaterRole: vi.fn(),
    command: vi.fn(),
  };
  const proto = HTMLDialogElement.prototype;
  const descriptors = Object.getOwnPropertyDescriptors(proto);
  Object.defineProperties(proto, {
    showModal: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = true;
      },
    },
    close: {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.open = false;
      },
    },
  });
  try {
    render(
      <NodeWatchlist
        api={api as unknown as StationDesktopApi}
        profile="watchlist-test"
        radio={radio}
        connected={false}
        directoryRevision=""
        nodeRevision="1"
        unreadRevision=""
        onOpenConversation={vi.fn()}
        onOpenRoom={vi.fn()}
      />,
    );
    const reading = await screen.findByRole('button', { name: /transmit queue/i });
    expect(reading).toHaveTextContent('0');
    expect(screen.queryByRole('button', { name: 'open chat' })).toBeNull();
    expect(screen.getAllByRole('button', { name: 'inspect node' })).toHaveLength(2);
    expect(api.nodeWatchlist).toHaveBeenCalledTimes(1);
    expect(api.contacts).not.toHaveBeenCalled();
    expect(api.nodeObservations).not.toHaveBeenCalled();
    fireEvent.click(reading);
    const inspector = await screen.findByRole('dialog', { name: 'old ridge' });
    await waitFor(() => {
      expect(api.nodeHistory).toHaveBeenCalled();
    });
    expect(api.nodeHistory.mock.calls[0]).toEqual(
      expect.arrayContaining([radio, peer, series.series_id]),
    );
    expect(within(inspector).getByRole('button', { name: 'request status' })).toBeDisabled();
    expect(api.repeaterRole).not.toHaveBeenCalled();
    expect(api.repeaterAction).not.toHaveBeenCalled();
    expect(api.command).not.toHaveBeenCalled();
    fireEvent.click(within(inspector).getByRole('button', { name: 'close details' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    for (const key of ['showModal', 'close'] as const) {
      if (descriptors[key]) Object.defineProperty(proto, key, descriptors[key]);
      else Reflect.deleteProperty(proto, key);
    }
  }
});
