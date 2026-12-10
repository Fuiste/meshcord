import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import type { StationDesktopApi, StationDesktopSnapshot } from '../../shared/stationDesktop';
import { StationAnalyzerSources } from './StationAnalyzerSources';

it('previews a custom source and subscribes only to selected channels with matching local fingerprints', async () => {
  const preview = {
    name: 'local fixture',
    base_url: 'https://fixture.example',
    channels: [
      { channel: 'region', name: '#region', fingerprint: 'match' },
      { channel: 'other', name: 'other', fingerprint: 'different' },
    ],
  };
  const api = {
    analyzerPreview: vi.fn().mockResolvedValue(preview),
    analyzerSources: vi.fn().mockResolvedValue({ sources: [] }),
  } as unknown as StationDesktopApi;
  const radio = '12'.repeat(32);
  const channel = {
    conversation_id: 'c',
    radio_id: radio,
    name: '#region',
    fingerprint: 'match',
    active: true,
    channel_index: 1,
    preview: null,
    last_message_id: null,
    unread_count: 0,
  };
  const snapshot: StationDesktopSnapshot = {
    api_version: 1,
    cursor: '1',
    next: null,
    devices: [],
    radios: [{ radio_id: radio, name: 'base', device_id: 'usb' }],
    capabilities: ['analyzer.sources.v1'],
    conversations: [
      channel,
      { ...channel, conversation_id: 'd', name: 'other', fingerprint: 'wrong' },
    ],
  };
  const run = vi.fn().mockResolvedValue(true);
  render(
    <StationAnalyzerSources
      profile="fixture"
      api={api}
      disabled={false}
      snapshot={snapshot}
      run={run}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'add analyzer' }));
  fireEvent.change(screen.getByLabelText('analyzer', { selector: 'select' }), {
    target: { value: 'custom' },
  });
  fireEvent.change(screen.getByLabelText('instance url'), {
    target: { value: 'https://fixture.example/#/channels' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'preview channels' }));
  const selection = await screen.findByRole('checkbox', { name: '#region' });
  expect(screen.queryByRole('checkbox', { name: /other/ })).toBeNull();
  expect(run).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'save source' })).toBeDisabled();
  fireEvent.click(selection);
  fireEvent.click(screen.getByRole('button', { name: 'save source' }));
  await waitFor(() => {
    expect(run).toHaveBeenCalledWith({
      kind: 'analyzer.save',
      source_id: expect.any(String),
      radio_id: radio,
      enabled: true,
      name: preview.name,
      base_url: preview.base_url,
      bindings: [{ conversation_id: 'c', channel: 'region' }],
    });
  });
});
