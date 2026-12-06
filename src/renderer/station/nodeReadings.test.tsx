import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { NodeObservations, NodeSeries } from '../../shared/stationNodes';
import { MS_PER_DAY } from '../../shared/timeConstants';
import { NodeReadings } from './NodeReadings';
import { formatNodeReading, nodeReadingLabel, nodeReadingSource } from './nodeReadingsFormat';
import { historySince } from './nodeReadingsHistory';

const radio = 'a'.repeat(64),
  peer = 'b'.repeat(64);
const now = Date.now(),
  observed_at = now - 1000;
const voltage: NodeSeries = {
  series_id: 'telemetry:17:voltage:value',
  source: 'telemetry',
  metric: 'voltage',
  channel: 17,
  field: 'value',
  unit: 'V',
  value: 4.1,
  observed_at,
  pinned: false,
};
const status: NodeSeries = {
  ...voltage,
  series_id: 'status:batt_milli_volts',
  metric: 'batt_milli_volts',
  source: 'status',
  channel: null,
  unit: 'mV',
  value: 4104,
};
function observations(series: NodeSeries[]): NodeObservations {
  return {
    radio_id: radio,
    peer_key: peer,
    status_at: observed_at,
    telemetry_at: observed_at,
    telemetry_truncated: false,
    series,
  };
}

it('keeps pins scoped to the receiving radio, remote peer and exact reading', async () => {
  let pinned = false;
  const api = {
    nodeHistory: vi.fn(),
    nodeObservations: vi.fn(() => Promise.resolve(observations([status, { ...voltage, pinned }]))),
    command: vi.fn(() => {
      pinned = true;
      return Promise.resolve();
    }),
  };
  const changed = vi.fn();
  render(
    <NodeReadings
      api={api}
      profile="observation-test"
      radio={radio}
      peer={peer}
      onPinsChange={changed}
    />,
  );
  const target = await screen.findByRole('button', {
    name: 'pin voltage · channel 17 to watchlist',
  });
  expect(screen.getByText('4.104 V')).toBeTruthy();
  expect(screen.getByText('4.10 V')).toBeTruthy();
  fireEvent.click(target);
  await waitFor(() => {
    expect(target.getAttribute('aria-pressed')).toBe('true');
  });
  expect(api.command).toHaveBeenCalledWith('observation-test', {
    kind: 'node.pin',
    radio_id: radio,
    peer_key: peer,
    series_id: voltage.series_id,
    pinned: true,
    command_id: expect.any(String),
  });
  expect(
    screen
      .getByRole('button', { name: 'pin battery voltage · status to watchlist' })
      .getAttribute('aria-pressed'),
  ).toBe('false');
  expect(changed).toHaveBeenCalledOnce();
});
it('retains zero, sparse reports, duplicate receipt times and explicit gaps across windows', async () => {
  const samples = [
    { observed_at: now - 65000, value: 0 },
    { observed_at: now - 65000, value: 1 },
    { observed_at: now - 43000, value: null },
    { observed_at, value: 4.1 },
  ];
  const api = {
    nodeObservations: vi.fn().mockResolvedValue(observations([voltage])),
    nodeHistory: vi.fn().mockResolvedValue({
      series: voltage,
      samples,
      truncated: true,
      radio_id: radio,
      peer_key: peer,
    }),
    command: vi.fn(),
  };
  render(
    <NodeReadings
      api={api}
      profile="history-test"
      radio={radio}
      peer={peer}
      initialSeries={voltage.series_id}
    />,
  );
  const selector = await screen.findByRole('combobox', { name: 'inspect observation' });
  expect(within(selector).getAllByRole('option')).toHaveLength(4);
  const missing = within(selector).getByRole<HTMLOptionElement>('option', { name: /unreported/ });
  fireEvent.change(selector, { target: { value: missing.value } });
  expect(screen.getByRole('status').textContent).toBe('unreported');
  const zero = within(selector).getByRole<HTMLOptionElement>('option', { name: /0\.00 V/ });
  fireEvent.change(selector, { target: { value: zero.value } });
  expect(screen.getByRole('status').textContent).toBe('0.00 V');
  expect(screen.getByRole('img', { name: /3 readings/ })).toBeTruthy();
  expect(screen.getByText(/showing the latest retained page/)).toBeTruthy();
  const [, , , seriesId, since, until] = api.nodeHistory.mock.calls[0];
  expect(seriesId).toBe(voltage.series_id);
  expect(until - since).toBe(7 * MS_PER_DAY);
  fireEvent.click(screen.getByRole('button', { name: 'all' }));
  await waitFor(() => {
    expect(api.nodeHistory.mock.lastCall?.[4]).toBeUndefined();
  });
  await screen.findByRole('img', { name: /3 readings/ });
});
it('drops an in-flight reply after the inspected peer changes', async () => {
  let receive!: (value: NodeObservations) => void;
  const delayed = new Promise<NodeObservations>((resolve) => {
    receive = resolve;
  });
  const different = 'c'.repeat(64);
  const api = {
    nodeHistory: vi.fn(),
    nodeObservations: vi
      .fn()
      .mockReturnValueOnce(delayed)
      .mockResolvedValueOnce({ ...observations([]), peer_key: different }),
    command: vi.fn(),
  };
  const props = { api, profile: 'scope-test', radio };
  const view = render(<NodeReadings {...props} peer={peer} />);
  view.rerender(<NodeReadings {...props} peer={different} />);
  await screen.findByText('no recorded readings for this node on this radio.');
  await act(async () => {
    receive(observations([voltage]));
    await delayed;
  });
  expect(screen.queryByText('4.10 V')).toBeNull();
  expect(api.nodeObservations).toHaveBeenCalledWith(props.profile, radio, different);
});
it('clamps calendar ranges at month end and keeps unknown metrics and channel zero intact', () => {
  expect(historySince('1m', new Date(2024, 2, 31, 12).getTime())).toBe(
    new Date(2024, 1, 29, 12).getTime(),
  );
  const other = {
    ...voltage,
    channel: 0,
    metric: 'sampleRate',
    field: 'probe_x',
    unit: 'Hz',
    value: 0,
  };
  expect(nodeReadingSource(other)).toBe('channel 0');
  expect(nodeReadingLabel(other)).toBe('sample rate · probe x');
  expect(formatNodeReading(other, 'imperial')).toBe('0 Hz');
  expect(formatNodeReading({ ...other, unit: 'm', value: -59 }, 'imperial')).toBe('-193.57 ft');
});
